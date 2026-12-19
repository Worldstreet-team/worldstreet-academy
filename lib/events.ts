import "server-only"
import { createHash, timingSafeEqual } from "node:crypto"
import { inspect } from "node:util"
import connectDB from "@/lib/db"
import { AppEvent, type AppEventLevel } from "@/lib/db/models"

/**
 * The log is read with a private key, not an admin role (Owen, 2026-12-19: it
 * is a maintenance tool, not an admin screen). Only the key's SHA-256 is here;
 * the key is 32 random bytes held off the repo, so the hash gives nothing away.
 */
const EVENT_LOG_KEY_SHA256 = "d9498cd17b9525924772da056a2fa4bb424c04e845f38aff3292149b57125c56"
export const EVENT_LOG_COOKIE = "ws_evlog"

export function isEventLogKey(key: string | null | undefined): boolean {
  if (!key) return false
  return timingSafeEqual(createHash("sha256").update(key).digest(), Buffer.from(EVENT_LOG_KEY_SHA256, "hex"))
}

/**
 * The platform event log. `recordEvent` writes one row to the AppEvent
 * collection; `captureConsole` (started from instrumentation.ts) sends every
 * server-side console.error / console.warn there too, so the failures the
 * code already catches and logs show up on /admin/events without touching
 * each call site.
 *
 * Nothing in here may throw or call console.error: a broken logger must never
 * break, or loop on, the request it is logging.
 */

export type EventInput = {
  level: AppEventLevel
  area: string
  event: string
  message: string
  userId?: string | null
  path?: string | null
  digest?: string | null
  /** Ids and short facts only. Never tokens, keys, passwords or email bodies. */
  meta?: Record<string, unknown>
}

const MAX_PER_MINUTE = 120
const REPEAT_WINDOW_MS = 60_000
const HEX24 = /^[a-f0-9]{24}$/i

// Local runs use the production database, so only the deployed app writes.
const enabled = process.env.NODE_ENV === "production"

const seen = new Map<string, number>()
let windowStart = 0
let windowCount = 0

/** Mask anything that looks like a key, token or connection string. */
export function scrub(text: string): string {
  return text
    .replace(/mongodb(\+srv)?:\/\/\S+/gi, "mongodb://[hidden]")
    .replace(/\bBearer\s+[\w.~+/-]+=*/gi, "Bearer [hidden]")
    .replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[hidden-token]")
    .replace(/\b(re|sk|pk|whsec|rk)_[A-Za-z0-9_]{12,}/g, "$1_[hidden]")
}

/** False when this event should be dropped: too many, or the same one again within a minute. */
function allow(key: string, now: number): boolean {
  if (now - windowStart > 60_000) {
    windowStart = now
    windowCount = 0
  }
  if (windowCount >= MAX_PER_MINUTE) return false
  const last = seen.get(key)
  if (last !== undefined && now - last < REPEAT_WINDOW_MS) return false
  if (seen.size > 500) seen.clear()
  seen.set(key, now)
  windowCount++
  return true
}

export async function recordEvent(input: EventInput): Promise<void> {
  if (!enabled) return
  try {
    const message = scrub(String(input.message)).slice(0, 2000) || "(no message)"
    if (!allow(`${input.level}|${input.event}|${message.slice(0, 200)}`, Date.now())) return
    await connectDB()
    await AppEvent.create({
      level: input.level,
      area: input.area.slice(0, 40),
      event: input.event.slice(0, 80),
      message,
      user: input.userId && HEX24.test(input.userId) ? input.userId : null,
      path: input.path ? scrub(input.path).slice(0, 300) : null,
      digest: input.digest ? input.digest.slice(0, 80) : null,
      meta: input.meta ?? {},
    })
  } catch {
    // Dropped on purpose: see the note at the top of this file.
  }
}

function describe(arg: unknown): string {
  if (typeof arg === "string") return arg
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`
  try {
    return inspect(arg, { depth: 1, breakLength: Infinity }).slice(0, 500)
  } catch {
    return "[unprintable]"
  }
}

/** "[Payments] wallet charge failed" → "payments". */
function areaOf(message: string): string {
  const tag = /^\s*\[([^\]]{1,40})\]/.exec(message)
  return tag ? tag[1].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "server" : "server"
}

let patched = false

/** Send every server console.error / console.warn to the event log as well. */
export function captureConsole(): void {
  if (patched || !enabled) return
  patched = true
  for (const level of ["error", "warn"] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      original(...args)
      try {
        const message = args.map(describe).join(" ")
        const error = args.find((a): a is Error => a instanceof Error)
        void recordEvent({
          level,
          area: areaOf(message),
          event: `console.${level}`,
          message,
          digest: error && "digest" in error && typeof error.digest === "string" ? error.digest : null,
          meta: error?.stack ? { stack: scrub(error.stack).slice(0, 4000) } : {},
        })
      } catch {
        // Never let logging break the caller.
      }
    }
  }
}
