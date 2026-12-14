import "server-only"

import mongoose from "mongoose"
import connectDB from "@/lib/db"
import {
  Course,
  Enrollment,
  Lesson,
  User,
  type ICoursePackage,
  type IPackageEntitlements,
  type PackageKey,
} from "@/lib/db/models"
import { canAccessLesson, entitlementsFor } from "@/lib/entitlements"
import type { CourseFormat } from "@/lib/course-format"
import { safeWebUrl } from "@/lib/faculty"
import { teachesPlan, teachingFilter } from "@/lib/teaching"

/**
 * Package-aware access for one student on one course — the single lookup the
 * web gates (lessons, materials, assessments, certificates, live classes,
 * instructor Q&A) share. Only access-granting enrollments count (active /
 * completed): a reservation, refund, suspension or cancellation reads as null
 * here and the caller's own enrollment rules handle it. Course staff (the
 * instructor, admins) have no enrollment, so they read as null too — callers
 * that let staff in check that first.
 */
export type CourseAccess = {
  enrollmentId: string
  packageKey: PackageKey | null
  packageName: string | null
  entitlements: IPackageEntitlements
  course: { id: string; slug: string; instructorId: string; packages: ICoursePackage[]; format: CourseFormat | null }
}

/** Enrollment statuses `getCourseAccess` reads as access-granting (its own `$in` filter). */
const ACCESS_GRANTING_STATUSES: ReadonlySet<string> = new Set(["active", "completed"])

type EnrollmentAccessRow = {
  _id: { toString(): string } | string
  status: string
  packageKey?: PackageKey | null
  packageName?: string | null
}

type CourseAccessRow = {
  _id: { toString(): string } | string
  slug: string
  instructor: { toString(): string } | string
  packages?: ICoursePackage[] | null
  /** A file product (template or guide) grants no services; see entitlementsFor. */
  format: CourseFormat | null | undefined
}

/**
 * Pure core of `getCourseAccess` — builds the same `CourseAccess` shape from
 * an already-loaded enrollment + course pair, with no DB read. A caller that
 * already has both rows (e.g. from a populate) should use this instead of
 * re-reading them. Mirrors `getCourseAccess`'s own `status: { $in: [...] }`
 * filter: an enrollment whose status isn't access-granting reads as null here
 * too, same as course staff (no enrollment) reading as null there.
 */
export function courseAccessFromRows(
  enrollment: EnrollmentAccessRow,
  course: CourseAccessRow
): CourseAccess | null {
  if (!ACCESS_GRANTING_STATUSES.has(enrollment.status)) return null
  const packages = course.packages ?? []
  const packageKey = enrollment.packageKey ?? null
  return {
    enrollmentId: enrollment._id.toString(),
    packageKey,
    packageName: enrollment.packageName ?? null,
    entitlements: entitlementsFor({ packages, format: course.format }, { packageKey }),
    course: {
      id: course._id.toString(),
      slug: course.slug,
      instructorId: course.instructor.toString(),
      packages,
      format: course.format ?? null,
    },
  }
}

export async function getCourseAccess(userId: string, courseId: string): Promise<CourseAccess | null> {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(courseId)) return null
  await connectDB()
  const [enrollment, course] = await Promise.all([
    Enrollment.findOne({ user: userId, course: courseId, status: { $in: ["active", "completed"] } })
      .select("_id status packageKey packageName")
      .lean(),
    Course.findById(courseId).select("slug instructor packages format").lean(),
  ])
  if (!enrollment || !course) return null
  return courseAccessFromRows(enrollment, course)
}

/**
 * Instructor Q&A gate for opening a NEW conversation. A student (role USER)
 * whose access-granting enrollments with this person all lack `instructorQa`
 * can't start a thread with them. "With this person" means a course they
 * teach: one they own or, while faculty, one they are assigned to
 * (lib/teaching.ts) — assigned faculty are gated exactly like the owner.
 * Existing threads, staff, and people with no enrollment with that instructor
 * are unaffected. Returns the refusal message, or null when the thread may be
 * created.
 */
export async function instructorQaRefusal(
  user: { id: string; role: string },
  recipientId: string
): Promise<string | null> {
  if (user.role !== "USER") return null
  if (!mongoose.isValidObjectId(recipientId)) return null
  await connectDB()
  // Their role decides whether assignments count (an unknown account owns at most).
  const recipient = await User.findById(recipientId).select("role").lean()
  const taught = await Course.find(teachingFilter({ id: recipientId, role: recipient?.role ?? "USER" }))
    .select("_id packages format instructor teachingPlans")
    .lean()
  if (taught.length === 0) return null
  const coursesById = new Map(taught.map((c) => [c._id.toString(), c]))
  const seats = await Enrollment.find({
    user: user.id,
    course: { $in: taught.map((c) => c._id) },
    status: { $in: ["active", "completed"] },
  })
    .select("course packageKey")
    .lean()
  // Only seats on a plan this person teaches are "with" them (lib/teaching.ts).
  const enrollments = seats.filter((e) => {
    const course = coursesById.get(e.course.toString())
    return course ? teachesPlan(course, recipientId, e.packageKey) : false
  })
  if (enrollments.length === 0) return null
  const includesQa = enrollments.some((e) => {
    const course = coursesById.get(e.course.toString())
    return course ? entitlementsFor(course, e).instructorQa : false
  })
  return includesQa ? null : "Instructor Q&A isn't included in your plan"
}

type LessonAccessRow = {
  _id: { toString(): string } | string
  minPackageKey?: PackageKey | null
  isFree?: boolean
  isPublished?: boolean
}

/**
 * Pure core of `lockedLessonIds` — filters an already-loaded lesson list
 * (course-wide, published or not) instead of reading it. Empty when there is
 * no access-granting enrollment (other gates decide) or nothing is tiered.
 */
export function lockedLessonIdsFromRows(access: CourseAccess | null, lessons: LessonAccessRow[]): Set<string> {
  if (!access) return new Set()
  return new Set(
    lessons
      .filter((lesson) => !canAccessLesson(access.course, lesson, access))
      .map((lesson) => lesson._id.toString())
  )
}

/**
 * Ids of the course's lessons this enrollment's package can't open. Empty when
 * there is no access-granting enrollment (other gates decide) or nothing is tiered.
 */
export async function lockedLessonIds(access: CourseAccess | null): Promise<Set<string>> {
  if (!access) return new Set()
  const lessons = await Lesson.find({ course: access.course.id }).select("_id minPackageKey isFree").lean()
  return lockedLessonIdsFromRows(access, lessons)
}

/**
 * Pure core of `openPublishedLessonIds` — filters an already-loaded
 * course-wide lesson list instead of reading it (twice). Unpublished rows
 * only feed `lockedLessonIdsFromRows`; they never contribute to the result.
 */
export function openPublishedLessonIdsFromRows(access: CourseAccess, lessons: LessonAccessRow[]): Set<string> {
  const locked = lockedLessonIdsFromRows(access, lessons)
  return new Set(
    lessons
      .filter((lesson) => lesson.isPublished)
      .map((lesson) => lesson._id.toString())
      .filter((id) => !locked.has(id))
  )
}

/**
 * Ids of the course's PUBLISHED lessons this enrollment's package opens — the
 * progress and completion denominator (the same set `completeLesson` counts).
 */
export async function openPublishedLessonIds(access: CourseAccess): Promise<Set<string>> {
  const lessons = await Lesson.find({ course: access.course.id })
    .select("_id minPackageKey isFree isPublished")
    .lean()
  return openPublishedLessonIdsFromRows(access, lessons)
}

/** Where "Start learning" / "Continue learning" opens the player for one learner. */
export type LearnStart = {
  lessonId: string
  /** `/dashboard/courses/<courseId>/learn/<lessonId>` */
  href: string
  /** The lesson they left off on, rather than the first one their package opens. */
  resumed: boolean
}

/**
 * The one answer to "where does this learner start?" — every start/continue
 * CTA and the course page's redirect use it. The lesson they left off on
 * (`Enrollment.lastAccessedLesson`) while it is published and their package
 * still opens it; otherwise the first published lesson the package opens, in
 * the player's order. Null without an access-granting enrollment (course staff
 * have none) or while the package opens no published lesson yet — the course
 * page shows its waiting state then.
 */
export async function getLearnStart(userId: string, courseId: string): Promise<LearnStart | null> {
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(courseId)) return null
  await connectDB()
  const [enrollment, course] = await Promise.all([
    Enrollment.findOne({ user: userId, course: courseId, status: { $in: ["active", "completed"] } })
      .select("_id status packageKey packageName lastAccessedLesson")
      .lean(),
    Course.findById(courseId).select("slug instructor packages format").lean(),
  ])
  if (!enrollment || !course) return null
  const access = courseAccessFromRows(enrollment, course)
  if (!access) return null
  const lessons = await Lesson.find({ course: courseId })
    .sort({ order: 1 })
    .select("_id minPackageKey isFree isPublished")
    .lean()
  const open = openPublishedLessonIdsFromRows(access, lessons)
  const lastId = enrollment.lastAccessedLesson?.toString() ?? null
  const resumed = lastId !== null && open.has(lastId)
  const lessonId = resumed ? lastId : lessons.map((lesson) => lesson._id.toString()).find((id) => open.has(id))
  if (!lessonId) return null
  return { lessonId, href: `/dashboard/courses/${courseId}/learn/${lessonId}`, resumed }
}

/**
 * The class community link (`Course.communityUrl`, set in the course editor)
 * for a learner whose enrollment grants access — pass their `getCourseAccess`.
 * It is a private group: a visitor, a reservation, a refund or staff
 * previewing (all null access) never get it.
 */
export async function classCommunityUrl(access: CourseAccess | null): Promise<string | null> {
  if (!access) return null
  await connectDB()
  const course = await Course.findById(access.course.id).select("communityUrl").lean()
  return safeWebUrl(course?.communityUrl)
}

/** True only when the user is enrolled on the lesson's course and their package can't open it. */
export async function isLessonLockedFor(userId: string, lessonId: string): Promise<boolean> {
  if (!mongoose.isValidObjectId(lessonId)) return false
  await connectDB()
  const lesson = await Lesson.findById(lessonId).select("course minPackageKey isFree").lean()
  if (!lesson) return false
  const access = await getCourseAccess(userId, lesson.course.toString())
  return access ? !canAccessLesson(access.course, lesson, access) : false
}
