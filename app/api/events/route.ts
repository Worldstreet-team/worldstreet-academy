import { NextRequest, NextResponse } from "next/server"
import { z } from "zod/v4"
import { getCurrentUser } from "@/lib/auth"
import { recordEvent, scrub } from "@/lib/events"

/**
 * Browser error beacon (lib/report-client-error.ts). Signed-out visitors can
 * reach it, so the body is hostile: size-capped, validated, rate-limited per
 * IP. Every outcome answers 204 with no body, so an attacker learns nothing.
 * Never console.error here: that is written to the event log and could loop.
 */

const MAX_BYTES = 8 * 1024
const MAX_PER_MINUTE = 10
const WINDOW_MS = 60_000
const MAX_TRACKED_IPS = 2000

const ReportSchema = z.object({
  kind: z.enum(["error", "unhandledrejection", "boundary"]),
  message: z.string().min(1).max(1000),
  stack: z.string().max(4000).optional(),
  url: z.string().max(300).optional(),
  digest: z.string().max(80).optional(),
})

const hits = new Map<string, { start: number; count: number }>()

/** True and counted when this IP still has room this minute. */
function take(ip: string, now: number): boolean {
  if (hits.size > MAX_TRACKED_IPS) hits.clear()
  const hit = hits.get(ip)
  if (!hit || now - hit.start >= WINDOW_MS) {
    hits.set(ip, { start: now, count: 1 })
    return true
  }
  if (hit.count >= MAX_PER_MINUTE) return false
  hit.count++
  return true
}

/** Same order as lib/actions/admin-login.ts clientIp(). */
function clientIp(req: NextRequest): string {
  return (
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    "unknown"
  )
}

/** pathname + search only: the origin is never stored. */
function pathOf(url: string | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url, "http://localhost")
    return u.pathname + u.search
  } catch {
    return null
  }
}

export async function POST(req: NextRequest) {
  try {
    const declared = Number(req.headers.get("content-length") ?? 0)
    if (declared > MAX_BYTES) return empty()

    const text = await req.text()
    if (Buffer.byteLength(text, "utf8") > MAX_BYTES) return empty()

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return empty()
    }
    const parsed = ReportSchema.safeParse(json)
    if (!parsed.success) return empty()

    if (!take(clientIp(req), Date.now())) return empty()

    let userId: string | null = null
    try {
      userId = (await getCurrentUser())?.id ?? null
    } catch {
      userId = null
    }

    const data = parsed.data
    await recordEvent({
      level: "error",
      area: "client",
      event: "client." + data.kind,
      message: data.message,
      userId,
      path: pathOf(data.url),
      digest: data.digest ?? null,
      meta: {
        stack: data.stack ? scrub(data.stack) : undefined,
        userAgent: (req.headers.get("user-agent") ?? "").slice(0, 200),
      },
    })
    return empty()
  } catch {
    return empty()
  }
}

function empty() {
  return new NextResponse(null, { status: 204 })
}
