import "server-only"

import mongoose, { Types } from "mongoose"
import { Course, Enrollment, User, type PackageKey } from "@/lib/db/models"
import { PROGRAM_KIND_FILTER } from "@/lib/course-kind"

/*
 * Who teaches a course (owner, 2026-10-19: "Assign teaching faculty"). The one
 * place that decides it. A course is taught by its owner (`Course.instructor`)
 * and by the faculty an admin assigned to it (`Course.teachingFaculty`).
 * An assignment counts only on a school program, and only while the person's
 * role is INSTRUCTOR or ADMIN: a faculty member demoted to USER stops teaching
 * at once, even while still listed. Teaching includes the program's lessons
 * (owner, 2026-11-04: "the tutor should be able to add the lessons";
 * `lessonCourse` in lib/actions/instructor.ts) but never ownership, prices,
 * the program's own copy, its exam or earnings — those stay with `instructor`.
 *
 * Admin access is not decided here: each call site keeps the admin rule it
 * already had.
 *
 * Plans (team, 2026-12-13): an assigned member may teach every plan or only
 * some of Basic, Standard and Executive (`Course.teachingPlans`). A limit
 * narrows which LEARNERS are theirs (students, grading, mentorship, messages,
 * "your instructor"); the program's lessons and classes stay shared. The owner
 * is never limited, and a learner with no plan on record (full access, from
 * before plans) belongs to everyone who teaches the program.
 */

type Teacher = { id: string; role: string }

function isFaculty(role: string): boolean {
  return role === "INSTRUCTOR" || role === "ADMIN"
}

/**
 * A `Course.find` filter for the courses this user teaches: the ones they own
 * and, while they are faculty, the programs they are assigned to. Anyone else
 * matches only what they own, as before assignments existed. With `plan`,
 * an assignment counts only where they teach that plan (the plans note above):
 * for work that belongs to one plan's learners, such as Executive mentorship.
 */
export function teachingFilter(user: Teacher, plan?: PackageKey) {
  const id = new Types.ObjectId(user.id)
  if (!isFaculty(user.role)) return { instructor: id }
  // Out: a row of theirs that lists plans and not this one.
  const teachesIt = plan
    ? { teachingPlans: { $not: { $elemMatch: { faculty: id, "plans.0": { $exists: true }, plans: { $ne: plan } } } } }
    : {}
  return { $or: [{ instructor: id }, { teachingFaculty: id, ...PROGRAM_KIND_FILTER, ...teachesIt }] }
}

/**
 * Ids of the courses a faculty member teaches (owns or is assigned to). Empty
 * for anyone else: teaching tools are faculty tools, and a call site that
 * refuses sellers keeps refusing them.
 */
export async function taughtCourseIds(user: Teacher, plan?: PackageKey): Promise<Types.ObjectId[]> {
  if (!isFaculty(user.role) || !mongoose.isValidObjectId(user.id)) return []
  const rows = await Course.find(teachingFilter(user, plan)).select("_id").lean()
  return rows.map((row) => row._id)
}

/**
 * The course (lean, with `fields`) when this faculty member teaches it, else
 * null. Null for anyone who isn't faculty.
 */
export async function teachesCourse(user: Teacher, courseId: string, fields = "_id", plan?: PackageKey) {
  if (!isFaculty(user.role) || !mongoose.isValidObjectId(user.id) || !mongoose.isValidObjectId(courseId)) return null
  return Course.findOne({ _id: courseId, ...teachingFilter(user, plan) })
    .select(fields)
    .lean()
}

type PlanRows = { faculty: { toString(): string }; plans?: PackageKey[] | null }[] | null | undefined

/** The plans this person teaches on a course: null = every plan (no limit set, or not listed). */
export function plansTaught(course: { teachingPlans?: PlanRows }, userId: string): PackageKey[] | null {
  const row = (course.teachingPlans ?? []).find((r) => r.faculty.toString() === userId)
  return row?.plans?.length ? row.plans : null
}

/** Whether this person teaches learners on `packageKey` of the course (see the plans note above). */
export function teachesPlan(
  course: { instructor?: { toString(): string } | null; teachingPlans?: PlanRows },
  userId: string,
  packageKey: PackageKey | null | undefined
): boolean {
  if (!packageKey || course.instructor?.toString() === userId) return true
  const plans = plansTaught(course, userId)
  return !plans || plans.includes(packageKey)
}

/**
 * The courses on which this person is limited to some plans, with those plans.
 * A course absent from the map is taught in full. Pass the ids to look at, or
 * none for every program they are assigned to.
 */
export async function planLimitsFor(userId: string, courseIds?: { toString(): string }[]): Promise<Map<string, PackageKey[]>> {
  const out = new Map<string, PackageKey[]>()
  if (!mongoose.isValidObjectId(userId) || (courseIds && courseIds.length === 0)) return out
  const rows = await Course.find({
    ...(courseIds ? { _id: { $in: courseIds.map((id) => id.toString()).filter((id) => mongoose.isValidObjectId(id)) } } : {}),
    "teachingPlans.faculty": new Types.ObjectId(userId),
    instructor: { $ne: new Types.ObjectId(userId) },
  })
    .select("teachingPlans")
    .lean()
  for (const course of rows) {
    const plans = plansTaught(course, userId)
    if (plans) out.set(course._id.toString(), plans)
  }
  return out
}

/** Whether a learner on `packageKey` of `courseId` is this person's, given their `planLimitsFor`. */
export function withinPlanLimits(
  limits: Map<string, PackageKey[]>,
  courseId: { toString(): string },
  packageKey: PackageKey | null | undefined
): boolean {
  const plans = limits.get(courseId.toString())
  return !plans || !packageKey || plans.includes(packageKey)
}

/**
 * Enrollments on a limited member's programs that are NOT theirs: learners on
 * plans they don't teach. Empty for anyone without limits. For filtering work
 * that hangs off an enrollment (submissions).
 */
export async function enrollmentsOutsideLimits(limits: Map<string, PackageKey[]>): Promise<Types.ObjectId[]> {
  if (limits.size === 0) return []
  const rows = await Enrollment.find({
    $or: [...limits].map(([course, plans]) => ({ course, packageKey: { $nin: [...plans, null] } })),
  })
    .select("_id")
    .lean()
  return rows.map((row) => row._id)
}

/** An assigned faculty member as a learner sees them. */
export type ProgramTeacher = { id: string; name: string; avatarUrl: string | null; headline: string | null }

/**
 * Per program: its assigned faculty who still hold a faculty role, in the
 * order they were assigned. A learner sees (and messages) them in place of the
 * owner. A course with none, or that isn't a program, is absent from the map.
 * With `planOf` (the learner's plan per course), only the faculty who teach
 * that plan are listed; a course whose faculty all teach other plans is absent,
 * so the learner falls back to its owner.
 */
export async function assignedFacultyFor(
  courseIds: string[],
  planOf?: Map<string, PackageKey | null | undefined>
): Promise<Map<string, ProgramTeacher[]>> {
  const out = new Map<string, ProgramTeacher[]>()
  const ids = [...new Set(courseIds)].filter((id) => mongoose.isValidObjectId(id))
  if (ids.length === 0) return out
  const courses = await Course.find({ _id: { $in: ids }, "teachingFaculty.0": { $exists: true }, ...PROGRAM_KIND_FILTER })
    .select("teachingFaculty teachingPlans")
    .lean()
  if (courses.length === 0) return out
  const people = await User.find({
    _id: { $in: courses.flatMap((c) => c.teachingFaculty ?? []) },
    role: { $in: ["INSTRUCTOR", "ADMIN"] },
  })
    .select("firstName lastName avatarUrl instructorProfile.headline")
    .lean()
  const byId = new Map(people.map((p) => [p._id.toString(), p]))
  for (const course of courses) {
    const plan = planOf?.get(course._id.toString())
    const members = (course.teachingFaculty ?? []).flatMap((id) => {
      const p = byId.get(id.toString())
      if (!p || !teachesPlan(course, id.toString(), plan)) return []
      return [
        {
          id: p._id.toString(),
          name: `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() || "Faculty member",
          avatarUrl: p.avatarUrl ?? null,
          headline: p.instructorProfile?.headline ?? null,
        },
      ]
    })
    if (members.length > 0) out.set(course._id.toString(), members)
  }
  return out
}

/**
 * Who hears about a course's teaching work (a mentorship request, a
 * submission, an Executive intake): its owner plus its assigned faculty who
 * still hold a faculty role, once each. With the learner's `packageKey`, only
 * the faculty who teach that plan.
 */
export async function courseTeacherIds(courseId: string, packageKey?: PackageKey | null): Promise<string[]> {
  if (!mongoose.isValidObjectId(courseId)) return []
  const course = await Course.findById(courseId).select("instructor").lean()
  if (!course) return []
  const faculty = (await assignedFacultyFor([courseId], packageKey ? new Map([[courseId, packageKey]]) : undefined)).get(courseId) ?? []
  return [...new Set([course.instructor.toString(), ...faculty.map((f) => f.id)])]
}
