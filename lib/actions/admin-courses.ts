"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import {
  Course,
  Meeting,
  Review,
  User,
  type CourseKind,
  type CourseReviewStatus,
  type ICourse,
  type PackageKey,
} from "@/lib/db/models"
import type { CourseStatus } from "@/lib/db/models/course"
import { applyRoleChange, requireAdmin } from "@/lib/auth/admin"
import { registerUrl } from "@/lib/auth/login-url"
import { sendFacultyInviteEmail } from "@/lib/email"
import { notifyUser } from "@/lib/notify"
import { PROGRAM_KIND_FILTER, courseKindOf } from "@/lib/course-kind"
import { courseFormatOf, hasDeliverable, isFileFormat, type CourseFormat } from "@/lib/course-format"
import { creatorPublishRefusal } from "@/lib/course-review"
import { courseDeletionRefusal, deleteCourseAndContent, isLiveOnWebsite } from "@/lib/course-deletion"
import { PACKAGE_KEYS, PACKAGE_LABEL, isOnSale } from "@/lib/entitlements"
import { plansTaught } from "@/lib/teaching"

const PAGE_SIZE = 20
const OBJECT_ID = /^[a-f0-9]{24}$/

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export type AdminCourseRow = {
  id: string
  title: string
  thumbnailUrl: string | null
  status: string
  /** Hidden courses: the status "Show on website" restores (null = through the Publish checks). */
  statusBeforeHidden: Exclude<CourseStatus, "archived"> | null
  pricing: string
  price: number | null
  level: string
  category: string
  instructorName: string
  instructorId: string
  enrolledCount: number
  totalLessons: number
  ratingAverage: number | null
  createdAt: string
  publishedAt: string | null
  availableAt: string | null
  preEnrollEnabled: boolean
  kind: CourseKind
  /** Marketplace listings only (lib/course-format.ts); null for programs and New Economy. */
  format: CourseFormat | null
  /** The marketplace quality review; "none" for programs and faculty courses. */
  reviewStatus: CourseReviewStatus
  reviewSubmittedAt: string | null
  reviewNote: string | null
  /** Sold by an approved seller (role USER), not by faculty. */
  sellerOwned: boolean
}

export async function adminListCourses(filters?: {
  status?: string
  search?: string
  page?: number
  /** "pending" — the marketplace review queue (/admin/courses?review=pending). */
  review?: string
}): Promise<{ courses: AdminCourseRow[]; total: number; page: number; pageCount: number }> {
  const empty = { courses: [], total: 0, page: 1, pageCount: 1 }
  try {
    await connectDB()
    await requireAdmin()

    // A browser-sent page: anything but a whole number from 1 is the first page (NaN and 0 reach skip() otherwise).
    const requested = Math.floor(Number(filters?.page))
    const page = Number.isSafeInteger(requested) && requested >= 1 ? requested : 1
    const query: Record<string, unknown> = {}
    // Only literal strings reach the query — a server action may be sent anything.
    if (typeof filters?.status === "string" && filters.status !== "all") query.status = filters.status
    if (filters?.review === "pending") query["review.status"] = "pending"
    if (filters?.search?.trim()) {
      query.title = new RegExp(escapeRegex(filters.search.trim()), "i")
    }

    const [rows, total] = await Promise.all([
      Course.find(query)
        // The review queue is first come, first served.
        .sort(filters?.review === "pending" ? { "review.submittedAt": 1 } : { createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("instructor", "firstName lastName role")
        .lean(),
      Course.countDocuments(query),
    ])

    return {
      courses: rows.map((c) => {
        const instructor = c.instructor as unknown as {
          _id?: { toString(): string }
          firstName?: string
          lastName?: string
          role?: string
        } | null
        return {
          id: c._id.toString(),
          title: c.title,
          thumbnailUrl: c.thumbnailUrl ?? null,
          status: c.status,
          statusBeforeHidden: c.status === "archived" ? (c.statusBeforeHidden ?? null) : null,
          pricing: c.pricing,
          price: c.price ?? null,
          level: c.level,
          category: c.category ?? "",
          instructorName: instructor
            ? `${instructor.firstName ?? ""} ${instructor.lastName ?? ""}`.trim() || "Unknown"
            : "Unknown",
          instructorId: instructor?._id?.toString() ?? "",
          enrolledCount: c.enrolledCount ?? 0,
          totalLessons: c.totalLessons ?? 0,
          ratingAverage: c.rating?.average ?? null,
          createdAt: c.createdAt.toISOString(),
          publishedAt: c.publishedAt ? new Date(c.publishedAt).toISOString() : null,
          availableAt: c.availableAt ? new Date(c.availableAt).toISOString() : null,
          preEnrollEnabled: c.preEnrollEnabled ?? true,
          kind: courseKindOf(c),
          format: courseFormatOf(c),
          reviewStatus: c.review?.status ?? "none",
          reviewSubmittedAt: c.review?.submittedAt ? new Date(c.review.submittedAt).toISOString() : null,
          reviewNote: c.review?.note ?? null,
          sellerOwned: instructor?.role === "USER",
        }
      }),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    }
  } catch (error) {
    console.error("Admin list courses error:", error)
    return empty
  }
}

/**
 * Why this course can't go live, or null. "Show on website" passes `wasLive`
 * for a course that was published when it was hidden: its lessons gate is
 * skipped (a catalogue program sells before its tutors add lessons), while the
 * price and the marketplace checks, which can change while it is hidden, still
 * apply.
 */
async function publishRefusal(course: ICourse, opts: { wasLive?: boolean } = {}): Promise<string | null> {
  // No course is free (isOnSale): set a price in the editor first.
  if (!isOnSale(course)) return "Can't publish a course without a price"
  if (!opts.wasLive) {
    const format = courseFormatOf(course)
    if (!hasDeliverable({ format, totalLessons: course.totalLessons ?? 0, productFile: course.productFile ?? null })) {
      return isFileFormat(format) ? "Can't publish a template or guide without its file" : "Can't publish a course with no lessons"
    }
  }
  // No way around the four checks: a Marketplace Creator's course is published
  // from its review page, or republished here only on content its checks cover.
  if (courseKindOf(course) === "marketplace") return creatorPublishRefusal(course)
  return null
}

const COURSE_STATUSES = ["draft", "published", "suspended", "closed", "archived"] as const

const CourseStatusInput = z.object({
  courseId: z.string().regex(OBJECT_ID),
  status: z.enum(COURSE_STATUSES),
})

/**
 * Admin course status lifecycle: draft ↔ published, plus the admin-only
 * verbs — suspended (temporarily offline), closed (no new enrollments),
 * archived ("Hide from website": out of the catalogue and checkout, while
 * enrolled learners keep their lessons). Hiding remembers the status it left
 * for adminShowCourse; any other change forgets it.
 */
export async function adminSetCourseStatus(
  courseId: string,
  status: "draft" | "published" | "suspended" | "closed" | "archived"
) {
  try {
    await connectDB()
    await requireAdmin()

    const parsed = CourseStatusInput.safeParse({ courseId, status })
    if (!parsed.success) return { success: false, error: "Course not found" }

    const course = await Course.findById(parsed.data.courseId)
    if (!course) return { success: false, error: "Course not found" }
    const previous = course.status
    const next = parsed.data.status
    if (previous === next) return { success: true }

    if (next === "published") {
      // 2026-11-12: "Reinstate" (from suspended) and reopening a closed course bring back a
      // course that was live, so the lessons gate is skipped as on "Show on website": catalogue
      // programs sell with 0 lessons, and Suspend → Reinstate left them stuck. The price and the
      // marketplace checks still apply.
      // const refusal = await publishRefusal(course)
      const wasLive = (previous === "suspended" || previous === "closed") && !!course.publishedAt
      const refusal = await publishRefusal(course, { wasLive })
      if (refusal) return { success: false, error: refusal }
    }

    course.status = next
    // undefined unsets it: only a hidden course carries the field.
    course.statusBeforeHidden = next === "archived" && previous !== "archived" ? previous : undefined
    if (next === "published" && !course.publishedAt) {
      course.publishedAt = new Date()
    }
    await course.save()

    const titleByStatus: Record<typeof next, string> = {
      published: "Your course was published",
      suspended: "Your course was temporarily suspended",
      closed: "Your course was closed to new enrollments",
      archived: "Your course was hidden from the website",
      draft: "Your course was moved to draft",
    }
    await notifyUser(course.instructor.toString(), {
      type: "course",
      title: titleByStatus[next],
      body: `"${course.title}" — updated by an administrator.`,
      href: `/instructor/courses/${course._id.toString()}`,
      courseId: course._id.toString(),
    })

    // The catalogue, school and program pages, the landing and the admin list all read status.
    revalidatePath("/", "layout")
    return { success: true }
  } catch (error) {
    console.error("Admin set course status error:", error)
    return { success: false, error: "Failed to update course status" }
  }
}

type AdminCourseResult<T> = { success: true; data: T } | { success: false; error: string }

/**
 * "Show on website": a hidden (archived) course goes back to the status it
 * had when an admin hid it. Back to published re-checks only what can change
 * while hidden — the price, and a Marketplace Creator's checks. A course
 * archived before Hide remembered anything goes through every Publish check.
 */
export async function adminShowCourse(courseId: string): Promise<AdminCourseResult<{ status: CourseStatus }>> {
  try {
    await connectDB()
    await requireAdmin()
    if (typeof courseId !== "string" || !OBJECT_ID.test(courseId)) return { success: false, error: "Course not found" }

    const course = await Course.findById(courseId)
    if (!course) return { success: false, error: "Course not found" }
    if (course.status !== "archived") return { success: true, data: { status: course.status } }

    const remembered = course.statusBeforeHidden ?? null
    const next = remembered ?? "published"
    if (next === "published") {
      const refusal = await publishRefusal(course, { wasLive: remembered === "published" })
      if (refusal) return { success: false, error: refusal }
    }

    course.status = next
    course.statusBeforeHidden = undefined
    if (next === "published" && !course.publishedAt) course.publishedAt = new Date()
    await course.save()

    await notifyUser(course.instructor.toString(), {
      type: "course",
      title: next === "published" ? "Your course is back on the website" : "Your course is no longer hidden",
      body: `"${course.title}" — updated by an administrator.`,
      href: `/instructor/courses/${course._id.toString()}`,
      courseId: course._id.toString(),
    })

    revalidatePath("/", "layout")
    return { success: true, data: { status: next } }
  } catch (error) {
    console.error("Admin show course error:", error)
    return { success: false, error: "Failed to show the course" }
  }
}

/**
 * Delete a course for good, with the content that exists only for it. Refused
 * when anyone has enrolled in or paid for it (lib/course-deletion.ts): that
 * course is hidden instead. Storage objects (R2, Cloudinary) are left in place,
 * and no money or learner record is touched: none can exist past the check.
 */
export async function adminDeleteCourse(courseId: string): Promise<AdminCourseResult<{ id: string }>> {
  try {
    await connectDB()
    await requireAdmin()
    if (typeof courseId !== "string" || !OBJECT_ID.test(courseId)) return { success: false, error: "Course not found" }

    const course = await Course.findById(courseId).lean()
    if (!course) return { success: false, error: "Course not found" }

    if (isLiveOnWebsite(course.status)) {
      return { success: false, error: "It's live on the website. Hide it from the website first, then delete it." }
    }

    const hideInstead = "Hide it from the website instead: learners who enrolled keep their access."
    const refusal = await courseDeletionRefusal(course._id)
    if (refusal) return { success: false, error: `${refusal} ${hideInstead}` }

    const id = course._id
    // Deletes the content with it, and puts the course back if an order slipped in (lib/course-deletion.ts).
    const lateRefusal = await deleteCourseAndContent(course)
    if (lateRefusal) return { success: false, error: `${lateRefusal} ${hideInstead}` }

    await notifyUser(course.instructor.toString(), {
      type: "course",
      title: "Your course was deleted",
      body: `"${course.title}" — deleted by an administrator.`,
      href: "/instructor/courses",
    })

    revalidatePath("/", "layout")
    return { success: true, data: { id: id.toString() } }
  } catch (error) {
    console.error("Admin delete course error:", error)
    return { success: false, error: "Failed to delete the course" }
  }
}

export type AdminReviewRow = {
  id: string
  rating: number
  title: string | null
  content: string | null
  reviewerName: string
  courseTitle: string
  courseId: string
  isApproved: boolean
  isHidden: boolean
  featured: boolean
  reportCount: number
  helpfulCount: number
  createdAt: string
}

export async function adminListReviews(filters?: {
  filter?: "all" | "reported" | "hidden" | "featured"
  page?: number
}): Promise<{ reviews: AdminReviewRow[]; total: number; page: number; pageCount: number }> {
  const empty = { reviews: [], total: 0, page: 1, pageCount: 1 }
  try {
    await connectDB()
    await requireAdmin()

    // A browser-sent page: anything but a whole number from 1 is the first page (NaN and 0 reach skip() otherwise).
    const requested = Math.floor(Number(filters?.page))
    const page = Number.isSafeInteger(requested) && requested >= 1 ? requested : 1
    const query: Record<string, unknown> = {}
    if (filters?.filter === "reported") query.reportCount = { $gt: 0 }
    if (filters?.filter === "hidden") query.isHidden = true
    if (filters?.filter === "featured") query.featured = true

    const [rows, total] = await Promise.all([
      Review.find(query)
        .sort({ reportCount: -1, createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("user", "firstName lastName")
        .populate("course", "title")
        .lean(),
      Review.countDocuments(query),
    ])

    return {
      reviews: rows.map((r) => {
        const reviewer = r.user as unknown as { firstName?: string; lastName?: string } | null
        const course = r.course as unknown as { _id?: { toString(): string }; title?: string } | null
        return {
          id: r._id.toString(),
          rating: r.rating,
          title: r.title ?? null,
          content: r.content ?? null,
          reviewerName: reviewer
            ? `${reviewer.firstName ?? ""} ${reviewer.lastName ?? ""}`.trim() || "Unknown"
            : "Unknown",
          courseTitle: course?.title ?? "Course",
          courseId: course?._id?.toString() ?? "",
          isApproved: r.isApproved,
          isHidden: r.isHidden,
          featured: r.featured ?? false,
          reportCount: r.reportCount ?? 0,
          helpfulCount: r.helpfulCount ?? 0,
          createdAt: r.createdAt.toISOString(),
        }
      }),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    }
  } catch (error) {
    console.error("Admin list reviews error:", error)
    return empty
  }
}

export async function adminSetReviewModeration(
  reviewId: string,
  changes: { isHidden?: boolean; isApproved?: boolean }
) {
  try {
    await connectDB()
    await requireAdmin()
    // 2026-11-12: a server action takes any argument; an object id is read as a Mongo operator.
    if (typeof reviewId !== "string" || !OBJECT_ID.test(reviewId)) return { success: false, error: "Review not found" }
    if (typeof changes !== "object" || changes === null) return { success: false, error: "Nothing to update" }

    const update: Record<string, boolean> = {}
    if (typeof changes.isHidden === "boolean") update.isHidden = changes.isHidden
    if (typeof changes.isApproved === "boolean") update.isApproved = changes.isApproved
    if (Object.keys(update).length === 0) return { success: false, error: "Nothing to update" }

    const review = await Review.findByIdAndUpdate(reviewId, { $set: update }, { new: true })
    if (!review) return { success: false, error: "Review not found" }

    revalidatePath("/admin/reviews")
    return { success: true }
  } catch (error) {
    console.error("Admin review moderation error:", error)
    return { success: false, error: "Failed to update review" }
  }
}

const FeatureReviewInput = z.object({
  reviewId: z.string().regex(/^[a-f0-9]{24}$/),
  featured: z.boolean(),
})

/**
 * Curate the homepage testimonials (spec §14). Only a review the landing can
 * actually show — approved, visible, 4–5★, with text — can be featured, so the
 * toggle never promises something the homepage won't render.
 */
export async function adminSetReviewFeatured(reviewId: string, featured: boolean) {
  try {
    await connectDB()
    await requireAdmin()

    const parsed = FeatureReviewInput.safeParse({ reviewId, featured })
    if (!parsed.success) return { success: false, error: "Invalid review" }

    const review = await Review.findById(parsed.data.reviewId).select("isApproved isHidden rating content").lean()
    if (!review) return { success: false, error: "Review not found" }

    if (
      parsed.data.featured &&
      (!review.isApproved || review.isHidden || review.rating < 4 || !review.content?.trim())
    ) {
      return { success: false, error: "Only approved, visible 4–5★ reviews with text can be featured" }
    }

    // Targeted write, no full-document validation: a legacy or Go-written review
    // that fails today's schema can still be curated.
    await Review.updateOne({ _id: review._id }, { $set: { featured: parsed.data.featured } })

    revalidatePath("/admin/reviews")
    revalidatePath("/")
    return { success: true }
  } catch (error) {
    console.error("Admin feature review error:", error)
    return { success: false, error: "Failed to update review" }
  }
}

/* ═══════════════════ teaching faculty (owner, 2026-10-19) ═══════════════════ */

/*
 * An admin assigns faculty to teach a school program: they run its classes,
 * mentorship and grading (lib/teaching.ts). The program's owner and its sales
 * share don't change, and nothing here touches money.
 */

const NOT_A_PROGRAM = "Only school programs have teaching faculty"

const AddTeachingInput = z.object({
  courseId: z.string().regex(OBJECT_ID, "Program not found"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, "Enter a full email address")
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a full email address"),
})

const RemoveTeachingInput = z.object({
  courseId: z.string().regex(OBJECT_ID, "Program not found"),
  userId: z.string().regex(OBJECT_ID, "Faculty member not found"),
})

export type TeachingFacultyMember = {
  id: string
  name: string
  email: string
  avatarUrl: string | null
  /** False once their role is no longer INSTRUCTOR or ADMIN: still listed, but not teaching. */
  teaching: boolean
  /** The plans they teach; null = every plan. */
  plans: PackageKey[] | null
}

type TeachingResult<T> = { success: true; data: T } | { success: false; error: string }

function personName(u: { firstName?: string | null; lastName?: string | null; email?: string | null }): string {
  return `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email || "Faculty member"
}

/** A program's assigned teaching faculty, in the order they were added. */
export async function adminListTeachingFaculty(
  courseId: string
): Promise<{ success: true; data: TeachingFacultyMember[]; invited: string[] } | { success: false; error: string }> {
  try {
    await connectDB()
    await requireAdmin()
    if (typeof courseId !== "string" || !OBJECT_ID.test(courseId)) return { success: false, error: "Program not found" }

    const course = await Course.findById(courseId).select("teachingFaculty teachingPlans pendingFaculty").lean()
    if (!course) return { success: false, error: "Program not found" }
    // Invited by email, no account yet (lib/faculty-invites.ts).
    const invited = course.pendingFaculty ?? []
    const ids = (course.teachingFaculty ?? []).map((id) => id.toString())
    if (ids.length === 0) return { success: true, data: [], invited }

    const users = await User.find({ _id: { $in: ids } }).select("firstName lastName email avatarUrl role").lean()
    const byId = new Map(users.map((u) => [u._id.toString(), u]))
    return {
      success: true,
      invited,
      data: ids.flatMap((id) => {
        const u = byId.get(id)
        if (!u) return []
        return [
          {
            id,
            name: personName(u),
            email: u.email,
            avatarUrl: u.avatarUrl ?? null,
            teaching: u.role === "INSTRUCTOR" || u.role === "ADMIN",
            plans: plansTaught(course, id),
          },
        ]
      }),
    }
  } catch (error) {
    console.error("Admin list teaching faculty error:", error)
    return { success: false, error: "Couldn't load this program's faculty" }
  }
}

export type AddTeachingResult =
  | { success: true; data: { userId: string | null; invited: boolean; emailed: boolean } }
  /** `canPromote`: the email is a student's; sending again with `makeInstructor` makes them an instructor. */
  | { success: false; error: string; canPromote?: boolean }

/**
 * Add an instructor to a program by email, in one step (team, 2026-12-19):
 * faculty are added; a student is made an instructor first, once the admin
 * confirms (`makeInstructor`); an email with no account is invited and joins
 * on their first sign-in (lib/faculty-invites.ts).
 */
export async function adminAddTeachingFaculty(
  courseId: string,
  email: string,
  makeInstructor = false
): Promise<AddTeachingResult> {
  try {
    await connectDB()
    const admin = await requireAdmin()
    const parsed = AddTeachingInput.safeParse({ courseId, email })
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again" }

    const course = await Course.findById(parsed.data.courseId).select("title kind instructor teachingFaculty pendingFaculty").lean()
    if (!course) return { success: false, error: "Program not found" }
    if (courseKindOf(course) !== "program") return { success: false, error: NOT_A_PROGRAM }

    const user = await User.findOne({ email: parsed.data.email }).select("role firstName lastName email").lean()
    if (!user) {
      if ((course.pendingFaculty ?? []).includes(parsed.data.email)) {
        return { success: false, error: "They're already invited. They join when they create their account." }
      }
      const invited = await Course.updateOne(
        { _id: course._id, ...PROGRAM_KIND_FILTER },
        { $addToSet: { pendingFaculty: parsed.data.email } }
      )
      if (invited.matchedCount === 0) return { success: false, error: NOT_A_PROGRAM }
      const mail = await sendFacultyInviteEmail({
        to: parsed.data.email,
        courseTitle: course.title,
        registerHref: registerUrl("/instructor"),
      })
      revalidatePath(`/admin/courses/${course._id.toString()}/edit`)
      return { success: true, data: { userId: null, invited: true, emailed: mail.success } }
    }
    if (user._id.toString() === course.instructor.toString()) return { success: false, error: "They already own this program." }
    // Before the promotion below: a former faculty member still listed here must not be made an instructor for nothing.
    if ((course.teachingFaculty ?? []).some((id) => id.toString() === user._id.toString())) {
      return { success: false, error: "They already teach this program." }
    }
    if (user.role !== "INSTRUCTOR" && user.role !== "ADMIN") {
      if (makeInstructor !== true) {
        return {
          success: false,
          canPromote: true,
          error: `${personName(user)} is a student account. Make them an instructor and add them to this program?`,
        }
      }
      const promoted = await applyRoleChange(admin, user._id.toString(), () => ({ role: "INSTRUCTOR", adminLevel: null }))
      if (!promoted.success) return { success: false, error: promoted.error }
      revalidatePath("/admin/users")
    }

    // Targeted write, filtered to programs again: a kind change since the read can't slip one through.
    const updated = await Course.updateOne(
      { _id: course._id, ...PROGRAM_KIND_FILTER },
      { $addToSet: { teachingFaculty: user._id } }
    )
    if (updated.matchedCount === 0) return { success: false, error: NOT_A_PROGRAM }

    if (updated.modifiedCount > 0) {
      await notifyUser(user._id.toString(), {
        type: "system",
        title: `You're teaching ${course.title}`,
        body: "An administrator added you to this program's teaching faculty. Its classes, mentorship and grading are in your instructor dashboard.",
        href: "/instructor",
        courseId: course._id.toString(),
      })
    }

    revalidatePath(`/admin/courses/${course._id.toString()}/edit`)
    revalidatePath("/instructor")
    return { success: true, data: { userId: user._id.toString(), invited: false, emailed: false } }
  } catch (error) {
    console.error("Admin add teaching faculty error:", error)
    return { success: false, error: "Couldn't add them to this program" }
  }
}

/** Take back an invite to teach that hasn't been claimed yet. */
export async function adminCancelFacultyInvite(courseId: string, email: string): Promise<TeachingResult<{ email: string }>> {
  try {
    await connectDB()
    await requireAdmin()
    const parsed = AddTeachingInput.safeParse({ courseId, email })
    if (!parsed.success) return { success: false, error: "Invite not found" }
    const updated = await Course.updateOne(
      { _id: parsed.data.courseId, pendingFaculty: parsed.data.email },
      { $pull: { pendingFaculty: parsed.data.email } }
    )
    if (updated.modifiedCount === 0) return { success: false, error: "Invite not found" }
    revalidatePath(`/admin/courses/${parsed.data.courseId}/edit`)
    return { success: true, data: { email: parsed.data.email } }
  } catch (error) {
    console.error("Admin cancel faculty invite error:", error)
    return { success: false, error: "Couldn't cancel the invite" }
  }
}

/** Take a faculty member off a program's teaching faculty. Their access ends on their next request. */
export async function adminRemoveTeachingFaculty(courseId: string, userId: string): Promise<TeachingResult<{ userId: string }>> {
  try {
    await connectDB()
    await requireAdmin()
    const parsed = RemoveTeachingInput.safeParse({ courseId, userId })
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again" }

    const course = await Course.findById(parsed.data.courseId).select("title").lean()
    if (!course) return { success: false, error: "Program not found" }

    const updated = await Course.updateOne(
      { _id: course._id, teachingFaculty: parsed.data.userId },
      { $pull: { teachingFaculty: parsed.data.userId, teachingPlans: { faculty: parsed.data.userId } } }
    )
    if (updated.modifiedCount === 0) return { success: false, error: "They don't teach this program." }

    // Their classes on this program that haven't started are cancelled the way a
    // host's "Cancel class" does it (endMeeting): ended, the admitted host row left.
    // That drops them from students' upcoming classes and the reminder cron; as
    // on a host's cancel, students get no notice. An unstarted class has no
    // attendance to close. Live classes stay with their host to end.
    const endedAt = new Date()
    const cancelled = await Meeting.updateMany(
      { courseId: course._id, hostId: parsed.data.userId, status: "scheduled", mentorshipSessionId: null },
      {
        $set: {
          status: "ended",
          endedAt,
          "participants.$[admitted].status": "left",
          "participants.$[admitted].leftAt": endedAt,
        },
      },
      { arrayFilters: [{ "admitted.status": "admitted" }] }
    )

    await notifyUser(parsed.data.userId, {
      type: "system",
      title: `You're no longer teaching ${course.title}`,
      body:
        cancelled.modifiedCount > 0
          ? `An administrator removed you from this program's teaching faculty. Your ${cancelled.modifiedCount === 1 ? "scheduled class on it was" : `${cancelled.modifiedCount} scheduled classes on it were`} cancelled.`
          : "An administrator removed you from this program's teaching faculty.",
      href: "/instructor",
      courseId: course._id.toString(),
    })

    revalidatePath(`/admin/courses/${course._id.toString()}/edit`)
    revalidatePath("/instructor")
    return { success: true, data: { userId: parsed.data.userId } }
  } catch (error) {
    console.error("Admin remove teaching faculty error:", error)
    return { success: false, error: "Couldn't remove them from this program" }
  }
}

/** Ensure the User model is registered before populate("instructor") in serverless cold paths. */
void User

const TeachingPlansInput = z.object({
  courseId: z.string().regex(OBJECT_ID, "Program not found"),
  userId: z.string().regex(OBJECT_ID, "Faculty member not found"),
  plans: z.array(z.enum(PACKAGE_KEYS)).max(PACKAGE_KEYS.length),
})

/**
 * Set the plans an assigned faculty member teaches on a program (team,
 * 2026-12-13). Every plan, or none ticked, clears the limit: they teach the
 * whole program. A limit narrows whose learners are theirs (lib/teaching.ts);
 * it touches no money.
 */
export async function adminSetTeachingPlans(
  courseId: string,
  userId: string,
  plans: PackageKey[]
): Promise<TeachingResult<{ userId: string; plans: PackageKey[] | null }>> {
  try {
    await connectDB()
    await requireAdmin()
    const parsed = TeachingPlansInput.safeParse({ courseId, userId, plans })
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again" }

    const chosen = PACKAGE_KEYS.filter((key) => parsed.data.plans.includes(key))
    const limit = chosen.length === 0 || chosen.length === PACKAGE_KEYS.length ? null : chosen

    const course = await Course.findOne({ _id: parsed.data.courseId, teachingFaculty: parsed.data.userId, ...PROGRAM_KIND_FILTER })
      .select("title")
      .lean()
    if (!course) return { success: false, error: "They don't teach this program." }

    // Drop their row, then write the new one: two targeted writes, never the whole array.
    await Course.updateOne({ _id: course._id }, { $pull: { teachingPlans: { faculty: parsed.data.userId } } })
    if (limit) {
      await Course.updateOne(
        { _id: course._id, teachingFaculty: parsed.data.userId },
        { $push: { teachingPlans: { faculty: parsed.data.userId, plans: limit } } }
      )
    }

    await notifyUser(parsed.data.userId, {
      type: "system",
      title: `Your plans on ${course.title} changed`,
      body: limit
        ? `You now teach the ${limit.map((key) => PACKAGE_LABEL[key]).join(" and ")} ${limit.length === 1 ? "plan" : "plans"}. Learners on other plans have another tutor.`
        : "You now teach every plan of this program.",
      href: "/instructor/students",
      courseId: course._id.toString(),
    })

    revalidatePath(`/admin/courses/${course._id.toString()}/edit`)
    revalidatePath("/instructor")
    return { success: true, data: { userId: parsed.data.userId, plans: limit } }
  } catch (error) {
    console.error("Admin set teaching plans error:", error)
    return { success: false, error: "Couldn't save their plans" }
  }
}
