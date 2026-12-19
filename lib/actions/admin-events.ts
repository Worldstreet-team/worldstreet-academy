"use server"

import connectDB from "@/lib/db"
import { AppEvent, type AppEventLevel } from "@/lib/db/models"
// Read with the private event log key on top of super admin (see lib/events.ts).
import { requireSuperAdmin } from "@/lib/auth/admin"
import { EVENT_LOG_COOKIE, isEventLogKey } from "@/lib/events"
import { cookies } from "next/headers"
import { revalidatePath } from "next/cache"
import { z } from "zod/v4"

const PAGE_SIZE = 30
const META_CAP = 6000

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const ListSchema = z.object({
  level: z.enum(["error", "warn", "info"]).optional(),
  area: z.string().max(40).optional(),
  q: z.string().optional(),
  page: z.number().int().min(1).optional(),
})

export type AdminEventRow = {
  id: string
  level: AppEventLevel
  area: string
  event: string
  message: string
  path: string | null
  digest: string | null
  user: { name: string; email: string } | null
  /** The meta object as pretty JSON, without `stack`, capped. */
  meta: string
  /** meta.stack when it is a string, capped. */
  stack: string | null
  createdAt: string
}

export type AdminEventsResult = {
  rows: AdminEventRow[]
  total: number
  page: number
  pageCount: number
  areas: string[]
  errors24h: number
}

/** The unlock form on /admin/events. A wrong key changes nothing and says nothing. */
export async function unlockEventLog(formData: FormData): Promise<void> {
  try {
    await connectDB()
    await requireSuperAdmin()
    const key = String(formData.get("key") ?? "").trim()
    if (!isEventLogKey(key)) return
    ;(await cookies()).set(EVENT_LOG_COOKIE, key, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/admin/events",
      maxAge: 60 * 60 * 24 * 180,
    })
    revalidatePath("/admin/events")
  } catch {
    // No console.error here: it is written to this same log (lib/events.ts).
  }
}

export async function adminListEvents(filters?: {
  level?: string
  area?: string
  q?: string
  page?: number
}): Promise<AdminEventsResult> {
  const empty: AdminEventsResult = { rows: [], total: 0, page: 1, pageCount: 1, areas: [], errors24h: 0 }
  try {
    await connectDB()
    await requireSuperAdmin()
    if (!isEventLogKey((await cookies()).get(EVENT_LOG_COOKIE)?.value)) return empty

    const parsed = ListSchema.safeParse(filters ?? {})
    if (!parsed.success) return empty
    const { level, area, page = 1 } = parsed.data
    const q = parsed.data.q?.slice(0, 100)

    const query: Record<string, unknown> = {}
    if (level) query.level = level
    if (area) query.area = area
    // Each word on its own, like admin-users: "payment failed" finds rows with both words.
    const terms = q?.trim().split(/\s+/).filter(Boolean).slice(0, 5) ?? []
    if (terms.length > 0) {
      query.$and = terms.map((term) => {
        const rx = new RegExp(escapeRegex(term), "i")
        return { $or: [{ message: rx }, { event: rx }, { path: rx }, { digest: rx }] }
      })
    }

    const [rows, total, areas, errors24h] = await Promise.all([
      AppEvent.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("user", "firstName lastName email username")
        .lean(),
      AppEvent.countDocuments(query),
      AppEvent.distinct("area"),
      AppEvent.countDocuments({
        level: "error",
        createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      }),
    ])

    return {
      rows: rows.map((e) => {
        const who = e.user as unknown as {
          firstName?: string
          lastName?: string
          username?: string
          email?: string
        } | null
        const meta: Record<string, unknown> = { ...(e.meta ?? {}) }
        const stack = typeof meta.stack === "string" ? meta.stack.slice(0, META_CAP) : null
        delete meta.stack
        const metaText = JSON.stringify(meta, null, 2)
        return {
          id: e._id.toString(),
          level: e.level,
          area: e.area,
          event: e.event,
          message: e.message,
          path: e.path ?? null,
          digest: e.digest ?? null,
          user: who
            ? {
                name: `${who.firstName ?? ""} ${who.lastName ?? ""}`.trim() || who.username || "Unknown",
                email: who.email ?? "",
              }
            : null,
          meta: metaText.length > META_CAP ? `${metaText.slice(0, META_CAP)}\n…` : metaText,
          stack,
          createdAt: e.createdAt.toISOString(),
        }
      }),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      areas: areas.filter((a): a is string => typeof a === "string").sort(),
      errors24h,
    }
  } catch {
    // No console.error here: it is written to this same log (lib/events.ts).
    return empty
  }
}
