"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import { Course, Enrollment, Order, User } from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth/actions"
import { requireSuperAdmin } from "@/lib/auth/admin"
import { TOKEN_MAX_MINOR, countedFrom, isOutsideMethod } from "@/lib/payment-channels"

/**
 * Faculty admin (Mr Greg, 2026-12-24): someone who oversees a set of programs
 * and sees only those programs' students and payments. It is not an admin
 * role: every /admin action still refuses them, so nothing outside their
 * programs can leak. Every read here is filtered by the programs stored on
 * their own account, re-read on each call.
 */

const IdSchema = z.string().regex(/^[a-f0-9]{24}$/, "Not found")
const MONEY_IN = ["paid", "enrolled"]
/** Places that count as a student, as on the admin overview. Other places are listed with their state. */
const SEATED = ["active", "completed"]
const PLACE_LABEL: Record<string, string> = { pre_enrolled: "Reserved, not started", expired: "Expired", refunded: "Refunded", suspended: "Suspended", cancelled: "Cancelled" }

type Named = { firstName?: string | null; lastName?: string | null; username?: string | null; email?: string | null }
function nameOf(u: Named | null | undefined): string {
  return `${u?.firstName ?? ""} ${u?.lastName ?? ""}`.trim() || u?.username || "Unknown"
}

export type FacultyProgram = {
  id: string
  title: string
  students: number
  platformMinor: number
  platformCount: number
  outsideMinor: number
  outsideCount: number
}
export type FacultyStudent = {
  id: string
  name: string
  email: string
  programTitle: string
  plan: string | null
  /** What they paid for this program in minor units; 0 = no payment recorded. */
  paidMinor: number
  /** "both" = more than one payment for this program, on different channels. */
  channel: "platform" | "outside" | "both" | null
  /** Set when the place is not a current one ("Suspended", "Cancelled" …), so its payment still has a row. */
  placeNote: string | null
  /** The day the payment counts from (outside payments count from one fixed day). */
  paidOn: string | null
  joinedAt: string
}
export type FacultyView = { programs: FacultyProgram[]; students: FacultyStudent[] }

export async function getFacultyView(): Promise<{ success: true; data: FacultyView } | { success: false; error: string }> {
  try {
    await connectDB()
    const me = await getCurrentUser()
    if (!me) return { success: false, error: "Not authorized" }
    const account = await User.findById(me.id).select("facultyAdminCourses").lean()
    const courseIds = account?.facultyAdminCourses ?? []
    if (courseIds.length === 0) return { success: false, error: "Not authorized" }

    const [courses, enrollments, orders] = await Promise.all([
      Course.find({ _id: { $in: courseIds } }).select("title").lean(),
      Enrollment.find({ course: { $in: courseIds } })
        .sort({ createdAt: -1 })
        .populate("user", "firstName lastName username email")
        .lean(),
      Order.find({ course: { $in: courseIds }, status: { $in: MONEY_IN } })
        .select("user course amountMinor paymentMethod createdAt")
        .sort({ createdAt: 1 })
        .lean(),
    ])

    const programs = new Map<string, FacultyProgram>(
      courses.map((c) => [
        c._id.toString(),
        { id: c._id.toString(), title: c.title, students: 0, platformMinor: 0, platformCount: 0, outsideMinor: 0, outsideCount: 0 },
      ])
    )
    // What each learner paid per program. A place of $1 or less is a staff or test place, not a fee.
    // Orders come oldest first: the first payment sets the day, and a second one on the other channel reads "both".
    const paid = new Map<string, { minor: number; channel: "platform" | "outside" | "both"; first: "platform" | "outside"; at: Date }>()
    for (const o of orders) {
      if (o.amountMinor <= TOKEN_MAX_MINOR) continue
      const program = programs.get(o.course.toString())
      if (!program) continue
      const channel = isOutsideMethod(o.paymentMethod) ? "outside" : "platform"
      program[`${channel}Minor`] += o.amountMinor
      program[`${channel}Count`] += 1
      const key = `${o.user.toString()}:${o.course.toString()}`
      const before = paid.get(key)
      paid.set(key, {
        minor: (before?.minor ?? 0) + o.amountMinor,
        channel: before && before.channel !== channel ? "both" : channel,
        first: before?.first ?? channel,
        at: before?.at ?? o.createdAt,
      })
    }

    const students: FacultyStudent[] = []
    for (const e of enrollments) {
      const program = programs.get(e.course.toString())
      const learner = e.user as unknown as (Named & { _id: { toString(): string } }) | null
      if (!program || !learner) continue
      const seated = SEATED.includes(e.status)
      const p = paid.get(`${learner._id.toString()}:${e.course.toString()}`)
      // A place that is not current is listed only when money was paid for it, so the rows add up to the totals.
      if (!seated && !p) continue
      if (seated) program.students += 1
      students.push({
        id: e._id.toString(),
        name: nameOf(learner),
        email: learner.email ?? "",
        programTitle: program.title,
        plan: e.packageName ?? e.packageKey ?? null,
        paidMinor: p?.minor ?? 0,
        channel: p?.channel ?? null,
        placeNote: seated ? null : (PLACE_LABEL[e.status] ?? e.status),
        paidOn: p ? countedFrom(p.first, p.at).toISOString() : null,
        joinedAt: e.createdAt.toISOString(),
      })
    }

    return {
      success: true,
      data: { programs: [...programs.values()].sort((a, b) => a.title.localeCompare(b.title)), students },
    }
  } catch (error) {
    console.error("[Faculty admin] view", error instanceof Error ? error.message : error)
    return { success: false, error: "Couldn't load your faculty" }
  }
}

// ── Super admin: who is a faculty admin, and of which programs ──

export type FacultyAdminRow = { id: string; name: string; email: string; programs: { id: string; title: string }[] }
export type FacultyAdminSetup = { admins: FacultyAdminRow[]; programs: { id: string; title: string }[] }

export async function superGetFacultyAdmins(): Promise<
  { success: true; data: FacultyAdminSetup } | { success: false; error: string }
> {
  try {
    await connectDB()
    await requireSuperAdmin()
    const [people, courses] = await Promise.all([
      User.find({ "facultyAdminCourses.0": { $exists: true } })
        .select("firstName lastName username email facultyAdminCourses")
        .lean(),
      // Every program, not only published ones: an unpublished one must still be untickable.
      Course.find({}).select("title status").sort({ title: 1 }).lean(),
    ])
    const title = new Map(courses.map((c) => [c._id.toString(), c.title]))
    return {
      success: true,
      data: {
        programs: courses.map((c) => ({
          id: c._id.toString(),
          title: c.status === "published" ? c.title : `${c.title} (not published)`,
        })),
        admins: people.map((u) => ({
          id: u._id.toString(),
          name: nameOf(u),
          email: u.email,
          programs: (u.facultyAdminCourses ?? []).map((c) => ({
            id: c.toString(),
            title: title.get(c.toString()) ?? "A deleted program",
          })),
        })),
      },
    }
  } catch (error) {
    const denied = error instanceof Error && error.message === "Not authorized"
    if (!denied) console.error("[Faculty admin] list", error instanceof Error ? error.message : error)
    return { success: false, error: denied ? "Not authorized" : "Couldn't load faculty admins" }
  }
}

/** Sets the programs a person oversees. An empty list removes their faculty admin page. */
export async function superSetFacultyAdmin(
  userId: string,
  courseIds: string[]
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    await connectDB()
    await requireSuperAdmin()
    const parsed = z.object({ userId: IdSchema, courseIds: z.array(IdSchema).max(50) }).safeParse({ userId, courseIds })
    if (!parsed.success) return { success: false, error: "Choose a person and their programs again." }
    const ids = [...new Set(parsed.data.courseIds)]
    if (ids.length && (await Course.countDocuments({ _id: { $in: ids } })) !== ids.length) {
      return { success: false, error: "One of those programs no longer exists." }
    }
    const res = await User.updateOne({ _id: parsed.data.userId }, { $set: { facultyAdminCourses: ids } })
    if (res.matchedCount === 0) return { success: false, error: "That account no longer exists." }
    revalidatePath("/admin/team")
    revalidatePath("/dashboard/faculty")
    return { success: true }
  } catch (error) {
    const denied = error instanceof Error && error.message === "Not authorized"
    if (!denied) console.error("[Faculty admin] set", error instanceof Error ? error.message : error)
    return { success: false, error: denied ? "Not authorized" : "Couldn't save the faculty admin" }
  }
}
