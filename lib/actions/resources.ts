"use server"

import { revalidatePath } from "next/cache"
import connectDB from "@/lib/db"
import { Course, Enrollment, Lesson, Resource, ResourceDownload, User } from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth/actions"
import {
  generatePresignedUploadUrl,
  generatePresignedDownloadUrl,
  generateResourceKey,
  deleteFromR2,
  resourceBucketIsPublic,
  R2_RESOURCE_BUCKET,
  RESOURCE_KEY_PREFIX,
} from "@/lib/r2"
import type { ResourceKind } from "@/lib/db/models/resource"
import { getCourseAccess, isLessonLockedFor, lockedLessonIds } from "@/lib/course-access"
import { teachesCourse, teachingFilter } from "@/lib/teaching"

// Instructors upload learning materials, students download them — but only
// once the server has confirmed they're enrolled. Files live in a private
// bucket and are only ever surfaced as short-lived signed URLs; a public
// direct link would make the paywall decorative.

const MAX_RESOURCE_BYTES = 100 * 1024 * 1024 // 100 MB

// Ids arrive from the browser untyped: an object such as {"$ne": null} would
// otherwise reach Mongo as an operator and match another course's rows.
const OBJECT_ID = /^[a-f0-9]{24}$/
const isId = (v: unknown): v is string => typeof v === "string" && OBJECT_ID.test(v)

/** Accepted document types, mapped to the default resource kind. */
const ALLOWED_MIME: Record<string, ResourceKind> = {
  "application/pdf": "pdf",
  "application/epub+zip": "ebook",
  "application/x-mobipocket-ebook": "ebook",
  "application/msword": "worksheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "worksheet",
  "application/vnd.ms-excel": "template",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "template",
  "application/vnd.ms-powerpoint": "slides",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "slides",
  "text/csv": "template",
  "application/zip": "template",
  // Windows browsers label a .zip this way (PRODUCT_MIME in lib/course-format.ts takes it too).
  "application/x-zip-compressed": "template",
}

export type ResourceListItem = {
  id: string
  title: string
  description: string
  kind: ResourceKind
  filename: string
  sizeBytes: number
  order: number
  isFree: boolean
  lessonId: string | null
  externalUrl: string | null
  downloadCount: number
  /** True when this viewer may not download it yet (not enrolled, not free). */
  locked: boolean
}

async function assertCourseOwner(courseId: string) {
  const user = await getCurrentUser()
  if (!user) return { error: "You need to be signed in" as const }
  if (!isId(courseId)) return { error: "Course not found" as const }
  const course = await Course.findById(courseId).select("instructor")
  if (!course) return { error: "Course not found" as const }
  if (course.instructor.toString() !== user.id && user.role !== "ADMIN") {
    return { error: "You don't own this course" as const }
  }
  // Owning a course isn't enough once the role is gone: a demoted instructor
  // (now a plain USER who isn't an approved seller) can't author resources.
  if (user.role === "USER" && (await User.findById(user.id).select("sellerStatus").lean())?.sellerStatus !== "approved") {
    return { error: "You don't own this course" as const }
  }
  return { user, course }
}

/**
 * Presigned PUT so the instructor's browser uploads straight to R2 (the file
 * never touches our server). Validates type and size before issuing.
 */
export async function getResourceUploadUrl(
  courseId: string,
  filename: string,
  contentType: string,
  sizeBytes: number
): Promise<{ success: boolean; uploadUrl?: string; storageKey?: string; kind?: ResourceKind; error?: string }> {
  try {
    await connectDB()
    const owner = await assertCourseOwner(courseId)
    if ("error" in owner) return { success: false, error: owner.error }

    const kind = ALLOWED_MIME[contentType]
    if (!kind) {
      return {
        success: false,
        error: "Unsupported file type. Upload a PDF, eBook, document, spreadsheet, slide deck or zip.",
      }
    }
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_RESOURCE_BYTES) {
      return { success: false, error: `File is too large (max ${MAX_RESOURCE_BYTES / 1024 / 1024} MB).` }
    }

    const storageKey = generateResourceKey(filename)
    // Signed as Content-Length, so the bucket refuses a PUT of any other size (the 100 MB cap was only checked here).
    const { uploadUrl } = await generatePresignedUploadUrl(storageKey, contentType, 3600, R2_RESOURCE_BUCKET, sizeBytes)
    return { success: true, uploadUrl, storageKey, kind }
  } catch (error) {
    console.error("Resource upload URL error:", error)
    return { success: false, error: "Failed to prepare upload. Please try again." }
  }
}

/** Attach an uploaded file (or an external link) to a course/lesson. */
export async function addResource(input: {
  courseId: string
  lessonId?: string | null
  title: string
  description?: string
  kind: ResourceKind
  storageKey?: string | null
  externalUrl?: string | null
  filename?: string
  mimeType?: string
  sizeBytes?: number
  isFree?: boolean
}): Promise<{ success: boolean; id?: string; error?: string }> {
  try {
    await connectDB()
    const owner = await assertCourseOwner(input.courseId)
    if ("error" in owner) return { success: false, error: owner.error }

    if (!input.title?.trim()) return { success: false, error: "Give the resource a title" }
    if (input.kind === "link") {
      if (!input.externalUrl?.trim()) return { success: false, error: "A link resource needs a URL" }
      if (!/^https?:\/\//i.test(input.externalUrl.trim())) return { success: false, error: "Enter the full link, starting with https://" }
    } else if (!input.storageKey) {
      return { success: false, error: "Upload a file first" }
    } else if (!input.storageKey.startsWith(RESOURCE_KEY_PREFIX) || input.storageKey.includes("..")) {
      // Only a key getResourceUploadUrl issued: never a submission, payment
      // proof or recording that shares the private bucket.
      return { success: false, error: "Upload the file again" }
    } else if (await Resource.exists({ storageKey: input.storageKey })) {
      // A key belongs to the one resource it was uploaded for. Another owner who
      // learns it (it's in a signed download link) can't attach it to their own
      // course, so they can neither hand the file out free nor delete it.
      return { success: false, error: "Upload the file again" }
    }
    if (input.lessonId && (!isId(input.lessonId) || !(await Lesson.exists({ _id: input.lessonId, course: input.courseId })))) {
      return { success: false, error: "That lesson isn't part of this course" }
    }

    const count = await Resource.countDocuments({ course: input.courseId })
    const doc = await Resource.create({
      course: input.courseId,
      lesson: input.lessonId || null,
      title: input.title.trim(),
      description: input.description?.trim() || "",
      kind: input.kind,
      storageKey: input.kind === "link" ? null : input.storageKey,
      externalUrl: input.kind === "link" ? input.externalUrl!.trim() : null,
      filename: input.filename || "",
      mimeType: input.mimeType || "",
      sizeBytes: input.sizeBytes || 0,
      order: count,
      isFree: Boolean(input.isFree),
    })

    revalidatePath(`/dashboard/courses/${input.courseId}`)
    revalidatePath(`/instructor/courses/${input.courseId}`)
    return { success: true, id: doc._id.toString() }
  } catch (error) {
    console.error("Add resource error:", error)
    return { success: false, error: "Failed to add resource" }
  }
}

export async function deleteResource(resourceId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await connectDB()
    if (!isId(resourceId)) return { success: false, error: "Resource not found" }
    const resource = await Resource.findById(resourceId)
    if (!resource) return { success: false, error: "Resource not found" }

    const owner = await assertCourseOwner(resource.course.toString())
    if ("error" in owner) return { success: false, error: owner.error }

    // Older rows may share a key (addResource refuses that now): the file goes
    // only with the last resource that points at it.
    if (resource.storageKey && !(await Resource.exists({ storageKey: resource.storageKey, _id: { $ne: resource._id } }))) {
      // Best-effort: a failed object delete shouldn't strand the DB record.
      await deleteFromR2(resource.storageKey, R2_RESOURCE_BUCKET)
    }
    await resource.deleteOne()

    revalidatePath(`/dashboard/courses/${resource.course.toString()}`)
    revalidatePath(`/instructor/courses/${resource.course.toString()}`)
    return { success: true }
  } catch (error) {
    console.error("Delete resource error:", error)
    return { success: false, error: "Failed to delete resource" }
  }
}

/**
 * Does this viewer have download rights for the course's paid materials?
 * "staff" (TEACH scope: an admin, the owner, or faculty assigned to teach it)
 * open every material; a "learner" (enrolled) opens what their plan's lessons
 * do. Uploading and removing stay OWNER scope (`assertCourseOwner`).
 */
async function hasCourseAccess(
  courseId: string,
  user: { id: string; role: string } | null
): Promise<"staff" | "learner" | false> {
  if (!user || !isId(courseId)) return false
  // 2026-11-12: staff and learners are told apart, so a plan's lesson locks never apply to staff.
  // if (user.role === "ADMIN") return true
  if (user.role === "ADMIN") return "staff"
  const course = await Course.findById(courseId).select("instructor")
  // if (course && course.instructor.toString() === user.id) return true
  if (course && course.instructor.toString() === user.id) return "staff"
  // 2026-11-12 (Owen): assigned teaching faculty download their program's materials too,
  // while their role is INSTRUCTOR or ADMIN (lib/teaching.ts). They were told to enroll.
  if (await teachesCourse(user, courseId)) return "staff"
  const enrollment = await Enrollment.findOne({
    user: user.id,
    course: courseId,
    status: { $in: ["active", "completed"] },
  }).select("_id")
  // return Boolean(enrollment)
  return enrollment ? "learner" : false
}

/**
 * Resource metadata for a course. Always safe to call: it returns titles and
 * sizes so the course page can advertise what's included, but marks anything
 * the viewer can't have as `locked` and never leaks a URL or storage key.
 */
export async function listCourseResources(courseId: string): Promise<ResourceListItem[]> {
  try {
    if (!isId(courseId)) return []
    await connectDB()
    const user = await getCurrentUser()
    const access = await hasCourseAccess(courseId, user)
    // Materials attached to a lesson the student's package can't open stay locked.
    // 2026-11-12: never for staff (a tutor who is also enrolled on a smaller plan).
    // const lockedLessons = user ? await lockedLessonIds(await getCourseAccess(user.id, courseId)) : new Set<string>()
    const lockedLessons =
      user && access !== "staff" ? await lockedLessonIds(await getCourseAccess(user.id, courseId)) : new Set<string>()

    const resources = await Resource.find({ course: courseId }).sort({ order: 1 }).lean()
    return resources.map((r) => {
      const unlocked = r.isFree || (access && !(r.lesson && lockedLessons.has(r.lesson.toString())))
      return {
        id: r._id.toString(),
        title: r.title,
        description: r.description,
        kind: r.kind,
        filename: r.filename,
        sizeBytes: r.sizeBytes,
        order: r.order,
        isFree: r.isFree,
        lessonId: r.lesson ? r.lesson.toString() : null,
        // Only expose the destination of a link once unlocked.
        externalUrl: unlocked ? r.externalUrl : null,
        downloadCount: r.downloadCount,
        locked: !unlocked,
      }
    })
  } catch (error) {
    console.error("List course resources error:", error)
    return []
  }
}

/**
 * Mint a short-lived download URL — the paywall. Enrollment is verified here,
 * server-side, on every request; the URL expires in 5 minutes so a shared link
 * dies quickly.
 */
export async function getResourceDownloadUrl(
  resourceId: string
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }

    if (!isId(resourceId)) return { success: false, error: "Resource not found" }
    const resource = await Resource.findById(resourceId)
    if (!resource) return { success: false, error: "Resource not found" }

    if (!resource.isFree) {
      const access = await hasCourseAccess(resource.course.toString(), user)
      if (!access) {
        return { success: false, error: "Enroll in this course to download its materials" }
      }
      // 2026-11-12: a plan's lesson locks are a learner's; staff (TEACH scope) open every material.
      // if (resource.lesson && (await isLessonLockedFor(user.id, resource.lesson.toString()))) {
      if (access !== "staff" && resource.lesson && (await isLessonLockedFor(user.id, resource.lesson.toString()))) {
        return { success: false, error: "This material belongs to a lesson outside your plan" }
      }
    }

    if (resource.kind === "link") {
      if (!resource.externalUrl) return { success: false, error: "This link is not available" }
      return { success: true, url: resource.externalUrl }
    }
    if (!resource.storageKey) return { success: false, error: "This file is not available" }

    if (resourceBucketIsPublic()) {
      // Loud, because it means the signed URL below is not actually protecting
      // anything — the object is fetchable without it.
      console.warn(
        "[Resources] R2_RESOURCES_BUCKET_NAME is unset — paid resources are in the PUBLIC bucket; signed URLs are not enforcing the paywall."
      )
    }

    const url = await generatePresignedDownloadUrl(resource.storageKey, {
      expiresIn: 300,
      downloadFilename: resource.filename || `${resource.title}`,
    })

    // Track the issue (analytics + audit trail); never block the download on it.
    try {
      await Promise.all([
        ResourceDownload.create({ resource: resource._id, course: resource.course, user: user.id }),
        Resource.updateOne({ _id: resource._id }, { $inc: { downloadCount: 1 } }),
      ])
    } catch (err) {
      console.error("[Resources] download tracking failed:", err)
    }

    return { success: true, url }
  } catch (error) {
    console.error("Get resource download URL error:", error)
    return { success: false, error: "Failed to prepare download" }
  }
}

export type FacultyMaterial = {
  id: string
  title: string
  kind: ResourceKind
  sizeBytes: number
  /** The lesson it is attached to; null = the whole program. */
  lesson: string | null
  isFree: boolean
}

export type FacultyMaterialsProgram = {
  id: string
  title: string
  /** The course page's materials section, where uploads and removals happen. */
  // 2026-11-12: null on a program the caller is assigned to teach: adding materials stays with its owner.
  // manageHref: string
  manageHref: string | null
  materials: FacultyMaterial[]
}

/**
 * The faculty Course Materials page (institutional blueprint §16): every
 * program the caller teaches (an admin too sees only their own, as on My
 * Courses) with its materials. Read only, and metadata only: neither a
 * storage key nor a link's destination is selected, so neither can leave.
 * Each material downloads through getResourceDownloadUrl's signed link.
 * Since 2026-11-12 (Owen) that includes the programs they are assigned to
 * teach (lib/teaching.ts), which they download from but don't manage.
 */
export async function getMyCourseMaterials(): Promise<
  { success: true; data: { programs: FacultyMaterialsProgram[]; total: number } } | { success: false; error: string }
> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }
    if (user.role !== "INSTRUCTOR" && user.role !== "ADMIN") return { success: false, error: "Instructors only" }

    // 2026-11-12: the programs they are assigned to teach as well as their own.
    // const courses = await Course.find({ instructor: user.id }).select("title").sort({ title: 1 }).lean()
    const courses = await Course.find(teachingFilter(user)).select("title instructor").sort({ title: 1 }).lean()
    if (courses.length === 0) return { success: true, data: { programs: [], total: 0 } }

    const resources = await Resource.find({ course: { $in: courses.map((c) => c._id) } })
      .select("course lesson title kind sizeBytes isFree order")
      .sort({ order: 1 })
      .lean()
    const lessonIds = [...new Set(resources.flatMap((r) => (r.lesson ? [r.lesson.toString()] : [])))]
    const lessons = lessonIds.length ? await Lesson.find({ _id: { $in: lessonIds } }).select("title").lean() : []
    const lessonTitle = new Map(lessons.map((l) => [l._id.toString(), l.title as string]))

    const byCourse = new Map<string, FacultyMaterial[]>()
    for (const r of resources) {
      const key = r.course.toString()
      const list = byCourse.get(key) ?? []
      list.push({
        id: r._id.toString(),
        title: r.title,
        kind: r.kind,
        sizeBytes: r.kind === "link" ? 0 : r.sizeBytes ?? 0,
        lesson: r.lesson ? (lessonTitle.get(r.lesson.toString()) ?? "A removed lesson") : null,
        isFree: Boolean(r.isFree),
      })
      byCourse.set(key, list)
    }

    return {
      success: true,
      data: {
        programs: courses.map((c) => ({
          id: c._id.toString(),
          title: c.title,
          // manageHref: `/instructor/courses/${c._id}#materials`,
          // OWNER scope (owner + admin) manages; an assigned tutor only downloads.
          manageHref:
            user.role === "ADMIN" || c.instructor.toString() === user.id ? `/instructor/courses/${c._id}#materials` : null,
          materials: byCourse.get(c._id.toString()) ?? [],
        })),
        total: resources.length,
      },
    }
  } catch (error) {
    console.error("[getMyCourseMaterials]", error)
    return { success: false, error: "Could not load your course materials" }
  }
}
