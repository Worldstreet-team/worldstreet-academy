import "server-only"

import connectDB from "@/lib/db"
import { Course, User } from "@/lib/db/models"
import { notifyUser } from "@/lib/notify"
import { PROGRAM_KIND_FILTER } from "@/lib/course-kind"

/**
 * An admin invited this email to teach a program before the account existed
 * (Course.pendingFaculty, team 2026-12-19). On their first verified sign-in the
 * account becomes an instructor and joins each program's teaching faculty.
 * Only a verified email claims, so nobody can sign up with someone else's
 * address and take the invite. Returns how many programs they joined. Never throws.
 */
export async function claimFacultyInvites(user: { id: string; email: string; verified: boolean }): Promise<number> {
  try {
    const email = user.email.trim().toLowerCase()
    if (!email || !user.verified) return 0
    await connectDB()
    const courses = await Course.find({ pendingFaculty: email, ...PROGRAM_KIND_FILTER }).select("title").limit(20).lean()
    if (courses.length === 0) return 0

    // A student becomes approved faculty; an instructor or admin keeps their role.
    await User.updateOne({ _id: user.id, role: "USER" }, { $set: { role: "INSTRUCTOR", instructorStatus: "approved" } })
    await Course.updateMany(
      { _id: { $in: courses.map((c) => c._id) }, pendingFaculty: email },
      { $addToSet: { teachingFaculty: user.id }, $pull: { pendingFaculty: email } }
    )
    for (const c of courses) {
      await notifyUser(user.id, {
        type: "system",
        title: `You're teaching ${c.title}`,
        body: "An administrator added you to this program's teaching faculty. Its classes, mentorship and grading are in your instructor dashboard.",
        href: "/instructor",
        courseId: c._id.toString(),
      })
    }
    return courses.length
  } catch (err) {
    console.error("[Faculty invites] claim failed:", err)
    return 0
  }
}
