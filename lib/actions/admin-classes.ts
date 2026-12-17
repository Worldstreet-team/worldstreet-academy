"use server"

import connectDB from "@/lib/db"
import { Course, Meeting, User } from "@/lib/db/models"
import { requireAdmin } from "@/lib/auth/admin"

/**
 * Live classes, admin side (team ask, 2026-12-17): the classes that are live
 * now and the ones coming up, so an admin can join one to observe without
 * asking the tutor for its link. Read only. Joining goes through joinMeeting,
 * which already lets an admin into any course class. Private mentorship
 * sessions and rooms with no course (interviews, quick meetings) are left out.
 */

export type AdminClassRow = {
  id: string
  title: string
  course: string
  host: string
  /** ISO: when it went live (live rows) or when it is scheduled (upcoming rows). */
  at: string | null
  inRoom: number
}

/** A scheduled class still shows for this long after its time, in case the tutor starts late. */
const LATE_START_MS = 3 * 60 * 60 * 1000

export async function adminListClasses(): Promise<{ live: AdminClassRow[]; upcoming: AdminClassRow[] } | null> {
  try {
    await connectDB()
    await requireAdmin()

    // In MongoDB `null` also matches a missing field.
    const classes = { courseId: { $ne: null }, mentorshipSessionId: null }
    const fields = "title hostId courseId status scheduledAt startedAt participants.status"
    const [live, upcoming] = await Promise.all([
      Meeting.find({ ...classes, status: "active" }).select(fields).sort({ startedAt: -1 }).limit(50).lean(),
      Meeting.find({ ...classes, status: "scheduled", scheduledAt: { $gte: new Date(Date.now() - LATE_START_MS) } })
        .select(fields)
        .sort({ scheduledAt: 1 })
        .limit(50)
        .lean(),
    ])

    const all = [...live, ...upcoming]
    const [hosts, courses] = await Promise.all([
      User.find({ _id: { $in: all.map((m) => m.hostId) } }).select("firstName lastName").lean(),
      Course.find({ _id: { $in: all.flatMap((m) => (m.courseId ? [m.courseId] : [])) } }).select("title").lean(),
    ])
    const hostName = new Map(hosts.map((u) => [u._id.toString(), `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim()]))
    const courseTitle = new Map(courses.map((c) => [c._id.toString(), c.title]))

    const row = (m: (typeof all)[number]): AdminClassRow => ({
      id: m._id.toString(),
      title: m.title,
      course: (m.courseId && courseTitle.get(m.courseId.toString())) || "Course removed",
      host: hostName.get(m.hostId.toString()) || "Tutor",
      at: (m.status === "active" ? m.startedAt : m.scheduledAt)?.toISOString() ?? null,
      inRoom: m.participants.filter((p) => p.status === "admitted").length,
    })
    return { live: live.map(row), upcoming: upcoming.map(row) }
  } catch {
    return null
  }
}
