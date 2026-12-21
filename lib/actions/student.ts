"use server"

import mongoose from "mongoose"
import connectDB from "@/lib/db"
import {
  Course,
  Enrollment,
  Bookmark,
  User,
  Lesson,
  WatchProgress,
  type ICoursePackage,
  type CourseKind,
  type IPackageEntitlements,
  type LessonType,
  type PackageKey,
} from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth"
import { schoolSlugOf, storedSlugsFor, type SchoolSlug } from "@/lib/schools"
import { programArt } from "@/lib/school-art"
import {
  FULL_ACCESS,
  ON_SALE_FILTER,
  PACKAGE_RANK,
  canAccessLesson,
  effectiveLessonTier,
  entitlementsFor,
  listPriceFromPackages,
  recordingsAllowed,
} from "@/lib/entitlements"
import {
  getCourseAccess,
  lockedLessonIds,
  openPublishedLessonIds,
  courseAccessFromRows,
  openPublishedLessonIdsFromRows,
} from "@/lib/course-access"
import { saveWithCertificateId } from "@/lib/certificate-id"
import { POINTS, awardPoints, pointKey } from "@/lib/points"
import { isCountryCode } from "@/lib/countries"
import { FACULTY_ROLES, courseCredit, creditsAcademy, isFacultyRole, safeWebUrl } from "@/lib/faculty"
import { facultySinceLabel } from "@/lib/faculty-credential"
import { cohortsForEnrollments } from "@/lib/cohort-calendar"
import { basicClassEndsAt, enrolmentInstant } from "@/lib/cohort-rules"
import { assignedFacultyFor, type ProgramTeacher } from "@/lib/teaching"
import { PROGRAM_KIND_FILTER, courseKindOf } from "@/lib/course-kind"
import { OPEN_KINDS_FILTER, kindIsOpen } from "@/lib/marketplace"
import { FORMAT_LABEL, courseFormatOf, isFileFormat, productTypeLabel, type CourseFormat } from "@/lib/course-format"

// ============================================================================
// TYPES
// ============================================================================

export type BrowseCourse = {
  id: string
  title: string
  /** Public URL key: `/programs/${slug}`. */
  slug: string
  description: string
  /** Spec §5 program blurb; null on legacy courses (fall back to `description`). */
  shortDescription: string | null
  /** The program's art: its own thumbnail, else its program art file, else its school's cover (`programArt`, lib/school-art.ts). Null only when none exists. */
  thumbnailUrl: string | null
  instructorId: string
  instructorName: string
  instructorAvatarUrl: string | null
  level: "beginner" | "intermediate" | "advanced"
  category: string
  /** Phase 0 taxonomy; null on courses not yet assigned to a school. */
  school: SchoolSlug | null
  pricing: "free" | "paid"
  price: number | null
  /** The regular price `price` is discounted from (that tier's `listPrice`), shown struck through; null = no discount. */
  listPrice: number | null
  /** Enabled package tiers on the course (0 = no package ladder). `price` is already the cheapest enabled tier. */
  tierCount: number
  status: string
  availableAt: string | null
  preEnrollEnabled: boolean
  totalLessons: number
  totalDuration: number
  enrolledCount: number
  rating: number | null
  /** First three "what you'll learn" lines, for the card's hover peek. Empty until the program has outcomes. */
  outcomes: string[]
  /** School program, marketplace course or New Economy course (`courseKindOf`). */
  kind: CourseKind
  /** Marketplace items only, via courseFormatOf: never null on a marketplace item, always null otherwise. */
  format: CourseFormat | null
  /**
   * Who a marketplace course credits: its creator's name, whether an outside
   * seller or a faculty member selling their own course (`creditsAcademy`,
   * Owen 2026-10-28). null credits the Academy's faculty — every program and
   * New Economy course, and the marketplace courses an admin owns.
   */
  sellerName: string | null
  /** First publication, ISO; null on legacy rows. The marketplace's "Newest" sort. */
  publishedAt: string | null
}

/** Marketplace credit for a course's owner — see BrowseCourse.sellerName. */
function sellerNameOf(
  kind: CourseKind,
  owner: { role?: string | null; firstName?: string | null; lastName?: string | null } | null
): string | null {
  if (!owner || creditsAcademy(kind, owner.role)) return null
  return `${owner.firstName ?? ""} ${owner.lastName ?? ""}`.trim() || null
}

/** Which kinds of course a catalogue read lists. */
function kindFilter(kind: CourseKind): Record<string, unknown> {
  return kind === "program" ? { ...PROGRAM_KIND_FILTER } : { kind }
}

export type StudentEnrollment = {
  id: string
  courseId: string
  courseTitle: string
  courseThumbnail: string | null
  instructorName: string
  instructorAvatarUrl: string | null
  progress: number
  totalLessons: number
  lastAccessedAt: string
  status: string
  courseAvailableAt: string | null
  firstLessonId: string | null
  /** Lesson to resume at — last accessed lesson, falling back to the first. */
  resumeLessonId: string | null
  /** Title of `resumeLessonId`; null when that lesson no longer exists. */
  resumeLessonTitle: string | null
  /** Package bought; null for legacy, free and pre-enrolled rows. */
  packageKey: PackageKey | null
  /** Package name snapshot taken at purchase. */
  packageName: string | null
  instructorId: string
  instructorHeadline: string | null
  /** The course credits the Academy, not its owner (`creditsAcademy`): there is no person's profile to open. */
  instructorIsAcademy: boolean
  /**
   * The program's assigned faculty who still hold a faculty role (lib/teaching.ts).
   * When there are any, the learner sees and messages them instead of the owner.
   */
  faculty: ProgramTeacher[]
  /** What the package includes. Legacy rows read FULL_ACCESS — that is access, never a label. */
  entitlements: IPackageEntitlements
  /** True only when `packageKey` is set AND the course still has that package. Badges require it. */
  explicitPackage: boolean
  /** Published lessons on the course this package opens — `openPublishedLessonIds`'s size, the set `progress` is measured over. */
  openLessons: number
  /**
   * Lessons in that same open set the student has completed — counted live, so
   * it stays true when lessons are published or unpublished after `progress`
   * (stored, recalculated only on a completion) was last written.
   */
  completedOpenLessons: number
  /**
   * A passing final exam still stands between this enrollment and completion:
   * the course requires its exam, the package includes assessment & certificate,
   * and the exam isn't passed — `markCourseComplete`'s own exam gate.
   */
  finalExamPending: boolean
  /** The player's last lesson (course order) — the page that carries the Finish button. */
  lastLessonId: string | null
  /** What the home hero shows about `resumeLessonId`; null when that lesson no longer exists. */
  resumeLesson: ResumeLesson | null
  /** The package's open lessons in course order, true where completed — the hero's per-lesson track. */
  lessonTrack: boolean[]
  /** The marketplace format; null for programs and New Economy courses. A template or guide is a file product. */
  format: CourseFormat | null
  /** The class community link (`Course.communityUrl`) — only on an access-granting enrollment; it's a private group. */
  communityUrl: string | null
  /** The program's school (`Course.school`); null when unassigned. */
  school: SchoolSlug | null
  /** The learner's cohort ("Cohort 001"), derived from the enrolment date (D20); null off the school programs and off active/completed rows. */
  cohortName: string | null
  /** ISO instant a Basic place's five-week class ends (`basicClassEndsAt`); null off Basic or with no cohort. */
  basicEndsAt: string | null
}

export type ResumeLesson = {
  title: string
  type: LessonType
  /** Video length in seconds; null for text and live lessons, or a video without a length. */
  durationSec: number | null
  sectionTitle: string | null
  /** 1-based place among the package's open lessons; null when the package doesn't open it. */
  number: number | null
  /** Seconds left of a video the student stopped partway through; null otherwise. */
  secondsLeft: number | null
}

export type StudentBookmark = {
  id: string
  courseId: string
  courseTitle: string
  courseThumbnail: string | null
  instructorName: string
  instructorAvatarUrl: string | null
  level: string
  pricing: string
  price: number | null
  rating: number | null
  enrolledCount: number
}

// 2026-11-12: ids arrive from the browser untyped — an object such as
// {"$ne": null} reaches Mongo as an operator and matches another course's rows.
const OBJECT_ID = /^[a-f0-9]{24}$/
function isId(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value)
}

/** Typed search text is matched literally, never as a pattern. */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// ---- Get authenticated user's MongoDB document ----
async function getAuthenticatedUser() {
  const authUser = await getCurrentUser()
  
  if (!authUser) {
    throw new Error("Not authenticated")
  }
  
  // getCurrentUser already fetches the user from DB — reuse directly.
  // Only fall back to findById if we need the full Mongoose doc.
  await connectDB()
  const user = await User.findById(authUser.id)
  
  if (!user) {
    throw new Error("User not found in database")
  }
  
  return user
}

// ============================================================================
// BROWSE COURSES (for students)
// ============================================================================

/**
 * Fetch published courses for the browse page
 */
export async function fetchBrowseCourses(options?: {
  level?: string
  pricing?: string
  search?: string
  school?: SchoolSlug
  /** Only this instructor's programs — "Courses taught" on /faculty/[username]. */
  instructorId?: string
  /**
   * Which half of the Academy: school programs (the default — every school,
   * program and dashboard listing), the marketplace, or New Economy courses.
   */
  kind?: CourseKind
}): Promise<BrowseCourse[]> {
  try {
    await connectDB()

    // Programs unless the caller names another kind — and only a known kind:
    // this is a server action, so the value may be anything.
    const kind: CourseKind =
      options?.kind === "marketplace" || options?.kind === "new-economy" ? options.kind : "program"
    // The marketplace is Coming soon (MARKETPLACE_OPEN): it lists nothing.
    if (!kindIsOpen(kind)) return []
    // Only courses on sale: no course is free (isOnSale).
    const query: Record<string, unknown> = { status: "published", ...kindFilter(kind), ...ON_SALE_FILTER }

    // A server action receives raw JSON: these filters reach the query only as
    // plain strings, never as operator objects like {"$ne": null} — else ignored.
    if (typeof options?.level === "string" && options.level && options.level !== "All") {
      query.level = options.level.toLowerCase()
    }
    if (typeof options?.school === "string" && options.school) {
      const current = schoolSlugOf(options.school)
      query.school = current ? { $in: storedSlugsFor(current) } : options.school
    }
    if (typeof options?.instructorId === "string" && mongoose.Types.ObjectId.isValid(options.instructorId)) {
      query.instructor = options.instructorId
    }
    // 2026-11-12: matched literally — a typed "?" or "(" made Mongo reject the
    // whole query (empty catalogue), and a crafted pattern could run slow.
    // if (options?.search) {
    //   query.$or = [
    //     { title: { $regex: options.search, $options: "i" } },
    //     { description: { $regex: options.search, $options: "i" } },
    //   ]
    // }
    if (typeof options?.search === "string" && options.search.trim()) {
      const rx = escapeRegex(options.search.trim().slice(0, 100))
      query.$or = [
        { title: { $regex: rx, $options: "i" } },
        { description: { $regex: rx, $options: "i" } },
      ]
    }

    const courses = await Course.find(query)
      .populate("instructor", "firstName lastName avatarUrl role")
      .sort({ enrolledCount: -1, createdAt: -1 })
      .lean()

    // 2026-11-12: a course whose owner account no longer exists would throw
    // below and empty the whole catalogue; it is left out instead.
    return courses.filter((course) => course.instructor).map((course) => {
      const instructor = course.instructor as unknown as {
        _id: { toString(): string }
        firstName: string
        lastName: string
        avatarUrl: string
        role: string
      }
      const courseKind = courseKindOf(course)
      const credit = courseCredit(courseKind, instructor)

      return {
        id: course._id.toString(),
        title: course.title,
        slug: course.slug,
        description: course.description,
        shortDescription: course.shortDescription ?? null,
        thumbnailUrl: programArt(course),
        instructorId: instructor._id.toString(),
        instructorName: credit.name,
        instructorAvatarUrl: credit.avatarUrl,
        level: course.level as "beginner" | "intermediate" | "advanced",
        category: course.category || "",
        school: schoolSlugOf(course.school),
        pricing: course.pricing as "free" | "paid",
        price: course.price,
        listPrice: listPriceFromPackages(course.packages),
        tierCount: (course.packages ?? []).filter((p) => p.enabled).length,
        status: course.status,
        availableAt: course.availableAt ? course.availableAt.toISOString() : null,
        preEnrollEnabled: course.preEnrollEnabled ?? true,
        totalLessons: course.totalLessons || 0,
        totalDuration: course.totalDuration || 0,
        enrolledCount: course.enrolledCount || 0,
        rating: course.rating?.average || null,
        outcomes: (course.whatYouWillLearn ?? []).slice(0, 3),
        kind: courseKind,
        format: courseFormatOf({ kind: courseKind, format: course.format }),
        sellerName: sellerNameOf(courseKind, instructor),
        publishedAt: course.publishedAt ? course.publishedAt.toISOString() : null,
      }
    })
  } catch (error) {
    console.error("Fetch browse courses error:", error)
    return []
  }
}

export type FreePreview = {
  lessonId: string
  lessonTitle: string
  /** Whole minutes; null when unknown. */
  minutes: number | null
  /** The lesson's poster, else the program's art. */
  posterUrl: string | null
  /** Public by the instructor's choice: only `isFree` lessons ever reach here. */
  videoUrl: string
  courseTitle: string
  courseSlug: string
  school: SchoolSlug | null
}

/**
 * Free preview video lessons from published programs, for the landing. The
 * same exposure rule as fetchPublicCourse: a videoUrl leaves the server only
 * when the instructor marked the lesson `isFree`. One per program, so a single
 * generous program cannot fill the rail.
 */
export async function fetchFreePreviewLessons(limit = 6): Promise<FreePreview[]> {
  try {
    await connectDB()
    const lessons = await Lesson.find({
      isFree: true,
      isPublished: true,
      type: "video",
      videoUrl: { $nin: [null, ""] },
    })
      .sort({ order: 1 })
      .limit(60)
      // School programs only: the marketplace and New Economy have their own pages.
      .populate({
        path: "course",
        match: { status: "published", ...PROGRAM_KIND_FILTER, ...ON_SALE_FILTER },
        select: "title slug school thumbnailUrl",
      })
      .select("title videoUrl videoDuration videoThumbnailUrl course")
      .lean()

    const seen = new Set<string>()
    const out: FreePreview[] = []
    for (const lesson of lessons) {
      const course = lesson.course as unknown as {
        _id: { toString(): string }
        title: string
        slug: string
        school?: string | null
        thumbnailUrl: string | null
      } | null
      if (!course || !lesson.videoUrl) continue // populate `match` nulls unpublished programs
      const courseId = course._id.toString()
      if (seen.has(courseId)) continue
      seen.add(courseId)
      out.push({
        lessonId: lesson._id.toString(),
        lessonTitle: lesson.title,
        minutes: lesson.videoDuration ? Math.max(1, Math.round(lesson.videoDuration / 60)) : null,
        posterUrl: lesson.videoThumbnailUrl || programArt(course),
        videoUrl: lesson.videoUrl,
        courseTitle: course.title,
        courseSlug: course.slug,
        school: schoolSlugOf(course.school),
      })
      if (out.length >= limit) break
    }
    return out
  } catch (error) {
    console.error("Fetch free previews error:", error)
    return []
  }
}

// ============================================================================
// PUBLIC COURSE DETAIL
// ============================================================================

export type PublicCourseLesson = {
  id: string
  title: string
  description: string | null
  type: "video" | "live" | "text"
  thumbnailUrl: string | null
  videoUrl: string | null
  content: string | null
  duration: number | null
  isFree: boolean
}

export type PublicCourse = {
  id: string
  title: string
  description: string
  thumbnailUrl: string | null
  instructorId: string
  instructorName: string
  instructorAvatarUrl: string | null
  instructorBio: string | null
  instructorHeadline: string | null
  instructorTotalStudents: number
  /** The course credits the Academy, not its owner (`creditsAcademy`): the instructor fields name the Academy's faculty. */
  creditsAcademy: boolean
  level: "beginner" | "intermediate" | "advanced"
  pricing: "free" | "paid"
  price: number | null
  availableAt: string | null
  preEnrollEnabled: boolean
  totalLessons: number
  totalDuration: number
  enrolledCount: number
  rating: number | null
  whatYouWillLearn: string[]
  requirements: string[]
  targetAudience: string[]
  lessons: PublicCourseLesson[]
}

/**
 * Fetch a single published course by ID for public view
 */
export async function fetchPublicCourse(courseId: string): Promise<PublicCourse | null> {
  try {
    if (!isId(courseId)) return null
    await connectDB()

    // 2026-11-12: a hidden (archived) program keeps its enrolled learners and
    // its staff — the player's "Overview" link 404'd for them. Anyone else
    // still only finds a published course.
    // const course = await Course.findOne({
    //   _id: courseId,
    //   status: "published",
    // })
    const course = await Course.findById(courseId)
      .populate("instructor", "firstName lastName avatarUrl bio role instructorProfile")
      .lean()

    if (!course) return null
    if (course.status !== "published") {
      const viewer = await getCurrentUser()
      const ownerId = (course.instructor as unknown as { _id?: { toString(): string } } | null)?._id?.toString()
      const keeps =
        !!viewer &&
        (viewer.role === "ADMIN" ||
          viewer.id === ownerId ||
          Boolean(
            await Enrollment.exists({ user: viewer.id, course: courseId, status: { $in: ["active", "completed"] } })
          ))
      if (!keeps) return null
    }

    const instructor = course.instructor as unknown as {
      _id: string
      firstName: string
      lastName?: string
      avatarUrl: string | null
      bio: string | null
      role?: string
      instructorProfile?: {
        headline: string | null
        totalStudents: number
      }
    } | null

    // Guard against missing instructor (deleted user, etc.)
    if (!instructor) return null
    const credit = courseCredit(courseKindOf(course), instructor)

    // Fetch lessons for this course with all needed fields (published only: a draft's title and free video must not show publicly)
    const lessons = await Lesson.find({ course: courseId, isPublished: true })
      .sort({ order: 1 })
      .select("title description type videoThumbnailUrl videoUrl content videoDuration isFree")
      .lean()
    
    return {
      id: course._id.toString(),
      title: course.title,
      description: course.description,
      thumbnailUrl: programArt(course),
      instructorId: instructor._id.toString(),
      instructorName: credit.name,
      instructorAvatarUrl: credit.avatarUrl,
      instructorBio: credit.academy ? null : instructor.bio,
      instructorHeadline: credit.academy ? null : instructor.instructorProfile?.headline || null,
      instructorTotalStudents: credit.academy ? 0 : instructor.instructorProfile?.totalStudents || 0,
      creditsAcademy: credit.academy,
      level: course.level as "beginner" | "intermediate" | "advanced",
      pricing: course.pricing as "free" | "paid",
      price: course.price,
      availableAt: course.availableAt ? course.availableAt.toISOString() : null,
      preEnrollEnabled: course.preEnrollEnabled ?? true,
      totalLessons: course.totalLessons || 0,
      totalDuration: course.totalDuration || 0,
      enrolledCount: course.enrolledCount || 0,
      rating: course.rating?.average || null,
      whatYouWillLearn: course.whatYouWillLearn || [],
      requirements: course.requirements || [],
      targetAudience: course.targetAudience || [],
      lessons: lessons.map((l) => ({
        id: l._id.toString(),
        title: l.title,
        description: l.description || null,
        type: l.type as "video" | "live" | "text",
        thumbnailUrl: l.videoThumbnailUrl || null,
        videoUrl: l.isFree ? (l.videoUrl || null) : null, // Only expose video URL for free lessons
        content: l.isFree ? (l.content || null) : null, // Only expose content for free lessons
        duration: l.videoDuration ? Math.round(l.videoDuration / 60) : null,
        isFree: l.isFree,
      })),
    }
  } catch (error) {
    console.error("Fetch public course error:", error)
    return null
  }
}

// ============================================================================
// PROGRAM PAGE (spec §6–§9) — /programs/[slug]
// ============================================================================

/** One purchasable tier as the public program page shows it (packages are public; nothing is stripped but `enabled`). */
export type PublicPackage = {
  key: PackageKey
  name: string
  tagline: string
  price: number
  /** Pre-discount price, whole USD — display only; struck through when above `price`. */
  listPrice: number | null
  /** "9 weeks" — how long the package runs; null when not stated. */
  duration: string | null
  features: string[]
  highlight: boolean
  ctaLabel: string | null
  entitlements: IPackageEntitlements
}

export type ProgramDetail = BrowseCourse & {
  ratingCount: number
  whatYouWillLearn: string[]
  requirements: string[]
  targetAudience: string[]
  instructorHeadline: string | null
  instructorBio: string | null
  instructorTotalStudents: number
  /** The instructor's faculty URL key; null when they aren't INSTRUCTOR/ADMIN, so no /faculty link is offered. */
  instructorUsername: string | null
  /**
   * Enabled tiers in ladder order (basic → standard → executive). Never empty:
   * a course without a ladder gets one synthesized "Full program" tier at the
   * course's own price, so every program renders the same components.
   */
  packages: PublicPackage[]
  /** A file product's public metadata (type and size); never the key or filename. */
  productFile: { typeLabel: string; sizeBytes: number } | null
}

const NO_ENTITLEMENTS: IPackageEntitlements = {
  liveClasses: false,
  instructorQa: false,
  assignments: false,
  certificate: false,
  mentorship: false,
  prioritySupport: false,
  recordings: false,
}

/**
 * Shared finder behind the program page (by slug) and checkout (by id). Only
 * a course on sale is found: a legacy free course has no program page and no
 * checkout (isOnSale) — its enrolled learners keep the dashboard course page.
 * Nor is a marketplace course while the marketplace is closed (MARKETPLACE_OPEN).
 */
async function findProgram(filter: { slug: string } | { _id: string }): Promise<ProgramDetail | null> {
  const course = await Course.findOne({ ...filter, status: "published", ...ON_SALE_FILTER, ...OPEN_KINDS_FILTER })
    .populate("instructor", "username role firstName lastName avatarUrl bio instructorProfile")
    .lean()

  if (!course) return null

  const instructor = course.instructor as unknown as {
    _id: { toString(): string }
    username: string
    role: string
    firstName: string
    lastName?: string
    avatarUrl: string | null
    bio: string | null
    instructorProfile?: { headline: string | null; totalStudents: number }
  } | null

  // Guard against missing instructor (deleted user, etc.)
  if (!instructor) return null
  const credit = courseCredit(courseKindOf(course), instructor)

  const format = courseFormatOf({ kind: courseKindOf(course), format: course.format })
  const fileFormat = isFileFormat(format) ? format : null
  const whatYouWillLearn = course.whatYouWillLearn ?? []
  const enabled = (course.packages ?? [])
    .filter((p) => p.enabled)
    .sort((a, b) => PACKAGE_RANK[a.key] - PACKAGE_RANK[b.key])

  const packages: PublicPackage[] =
    enabled.length > 0
      ? enabled.map((p) => ({
          key: p.key,
          name: p.name,
          tagline: p.tagline ?? "",
          price: p.price,
          listPrice: p.listPrice ?? null,
          duration: p.duration ?? null,
          features: p.features ?? [],
          highlight: Boolean(p.highlight),
          ctaLabel: p.ctaLabel ?? null,
          entitlements: { ...NO_ENTITLEMENTS, ...p.entitlements, recordings: recordingsAllowed(p.entitlements) },
        }))
      : [
          {
            key: "standard",
            name: fileFormat ? FORMAT_LABEL[fileFormat] : courseKindOf(course) === "program" ? "Full program" : "Full course",
            tagline: "",
            // On sale (the finder's filter), so the course's own price.
            price: course.price ?? 0,
            listPrice: null,
            duration: null,
            features: whatYouWillLearn,
            highlight: false,
            ctaLabel: fileFormat ? "Buy now" : null,
            entitlements: fileFormat ? NO_ENTITLEMENTS : FULL_ACCESS,
          },
        ]

  return {
    id: course._id.toString(),
    title: course.title,
    slug: course.slug,
    description: course.description,
    shortDescription: course.shortDescription ?? null,
    thumbnailUrl: programArt(course),
    instructorId: instructor._id.toString(),
    instructorName: credit.name,
    instructorAvatarUrl: credit.avatarUrl,
    level: course.level as "beginner" | "intermediate" | "advanced",
    category: course.category || "",
    school: schoolSlugOf(course.school),
    pricing: course.pricing as "free" | "paid",
    price: course.price,
    listPrice: listPriceFromPackages(course.packages),
    tierCount: enabled.length,
    status: course.status,
    availableAt: course.availableAt ? course.availableAt.toISOString() : null,
    preEnrollEnabled: course.preEnrollEnabled ?? true,
    totalLessons: course.totalLessons || 0,
    totalDuration: course.totalDuration || 0,
    enrolledCount: course.enrolledCount || 0,
    rating: course.rating?.average || null,
    outcomes: whatYouWillLearn.slice(0, 3),
    kind: courseKindOf(course),
    format,
    sellerName: sellerNameOf(courseKindOf(course), instructor),
    publishedAt: course.publishedAt ? course.publishedAt.toISOString() : null,
    ratingCount: course.rating?.count || 0,
    whatYouWillLearn,
    requirements: course.requirements ?? [],
    targetAudience: course.targetAudience ?? [],
    instructorHeadline: credit.academy ? null : instructor.instructorProfile?.headline || null,
    instructorBio: credit.academy ? null : instructor.bio,
    instructorTotalStudents: credit.academy ? 0 : instructor.instructorProfile?.totalStudents || 0,
    // The course is published, so an INSTRUCTOR/ADMIN teaching it is faculty —
    // but an Academy-credited course links to no one's profile.
    instructorUsername: !credit.academy && isFacultyRole(instructor.role) ? instructor.username : null,
    packages,
    productFile:
      fileFormat && course.productFile
        ? { typeLabel: productTypeLabel(course.productFile.mimeType), sizeBytes: course.productFile.sizeBytes }
        : null,
  }
}

/**
 * Fetch one published program by slug for the public program page.
 */
export async function fetchProgramBySlug(slug: string): Promise<ProgramDetail | null> {
  try {
    // 2026-11-12: a string only — an operator object matched the first program.
    if (typeof slug !== "string" || slug.length === 0 || slug.length > 200) return null
    await connectDB()
    return await findProgram({ slug })
  } catch (error) {
    console.error("Fetch program by slug error:", error)
    return null
  }
}

/**
 * The same program by course id — checkout's order summary and package
 * switcher. Invalid ids and unpublished courses resolve to null.
 */
export async function fetchProgramById(courseId: string): Promise<ProgramDetail | null> {
  try {
    if (!mongoose.isValidObjectId(courseId)) return null
    await connectDB()
    return await findProgram({ _id: courseId })
  } catch (error) {
    console.error("Fetch program by id error:", error)
    return null
  }
}

/**
 * Slug for a published course id — the old `/courses/[id]` route redirects
 * through this. Non-ObjectId input, unpublished courses and courses not on
 * sale (no program page; isOnSale) resolve to null.
 */
export async function fetchProgramSlug(courseId: string): Promise<string | null> {
  try {
    if (!mongoose.isValidObjectId(courseId)) return null
    await connectDB()
    const course = await Course.findOne({ _id: courseId, status: "published", ...ON_SALE_FILTER, ...OPEN_KINDS_FILTER })
      .select("slug").lean()
    return course?.slug ?? null
  } catch (error) {
    console.error("Fetch program slug error:", error)
    return null
  }
}

// ============================================================================
// LEARN PAGE - Course content with full lesson details
// ============================================================================

export type LearnLesson = {
  id: string
  courseId: string
  title: string
  description: string
  type: "video" | "live" | "text"
  videoUrl: string | null
  thumbnailUrl: string | null
  content: string | null
  duration: number | null
  order: number
  isFree: boolean
  /** Draft lessons never count toward progress (docs/go-patches-phase-3.md R3). */
  isPublished: boolean
  /** The student's package can't open this lesson — media is withheld and the page shows a lock notice. */
  locked: boolean
  /** Tier that opens a locked lesson; null when the lesson is open. */
  requiredPackage: PackageKey | null
}

export type LearnCourse = {
  id: string
  title: string
  instructorId: string
  instructorName: string
  instructorAvatarUrl: string | null
  rating: number | null
  slug: string
  /** The viewer's package; null for legacy enrollments and for course staff. */
  packageKey: PackageKey | null
  /** What the viewer's package includes — full access for the course's instructor and admins. */
  entitlements: IPackageEntitlements
  /** False when the caller isn't enrolled — paid lesson media is withheld. */
  hasAccess: boolean
  lessons: LearnLesson[]
}

/**
 * Fetch course and lessons for the learn page.
 *
 * Access is enforced server-side: full lesson media (videoUrl/content) is only
 * returned to enrolled students, the course's instructor, or admins. Everyone
 * else gets metadata plus free-preview lessons only — a paid course can no
 * longer be consumed by navigating straight to the learn URL.
 */
export async function fetchCourseForLearning(courseId: string): Promise<LearnCourse | null> {
  try {
    // 2026-11-12: {"$ne": null} as the id matched any enrollment of the caller
    // (hasAccess) and every course's lessons — paid media of all programs.
    if (!isId(courseId)) return null
    await connectDB()

    const { Lesson, Enrollment } = await import("@/lib/db/models")
    const { getCurrentUser } = await import("@/lib/auth/actions")

    const course = await Course.findById(courseId)
      .populate("instructor", "firstName lastName avatarUrl role")
      .lean()

    if (!course) return null

    const user = await getCurrentUser()
    let hasAccess = false
    // Staff preview drafts; everyone else gets only published lessons (a draft's
    // title, video and content must not reach a learner, a visitor or auto-advance).
    let isStaff = false
    let enrollment: { packageKey: PackageKey | null } | null = null
    if (user) {
      if (user.role === "ADMIN") {
        hasAccess = true
        isStaff = true
      } else if (
        (course.instructor as unknown as { _id?: { toString(): string } })?._id?.toString() === user.id
      ) {
        hasAccess = true
        isStaff = true
      } else {
        const found = await Enrollment.findOne({
          user: user.id,
          course: courseId,
          status: { $in: ["active", "completed"] },
        }).select("_id packageKey")
        hasAccess = Boolean(found)
        enrollment = found ? { packageKey: found.packageKey ?? null } : null
      }
    }

    // 2026-11-12: null when the owner's account no longer exists — the player
    // threw on it and an enrolled learner got a 404.
    const instructor = course.instructor as unknown as {
      _id: { toString(): string }
      firstName: string
      lastName: string
      avatarUrl: string
      role: string
    } | null
    const credit = courseCredit(courseKindOf(course), instructor)

    const lessons = await Lesson.find(isStaff ? { course: courseId } : { course: courseId, isPublished: true })
      .sort({ order: 1 })
      .lean()

    const packages = course.packages ?? []

    return {
      id: course._id.toString(),
      title: course.title,
      // instructorId: instructor._id.toString(),
      instructorId: instructor?._id.toString() ?? "",
      instructorName: credit.name,
      instructorAvatarUrl: credit.avatarUrl,
      rating: course.rating?.average || null,
      slug: course.slug,
      packageKey: enrollment?.packageKey ?? null,
      entitlements: entitlementsFor({ packages, format: course.format }, enrollment),
      hasAccess,
      lessons: lessons.map((l) => {
        // Staff have no enrollment → nothing locks for them.
        const locked = hasAccess && !canAccessLesson({ packages }, l, enrollment)
        const unlocked = (hasAccess && !locked) || l.isFree
        return {
          id: l._id.toString(),
          courseId: courseId,
          title: l.title,
          description: l.description || "",
          type: l.type as "video" | "live" | "text",
          videoUrl: unlocked ? (l.videoUrl || null) : null,
          thumbnailUrl: l.videoThumbnailUrl || null,
          content: unlocked ? (l.content || null) : null,
          duration: l.videoDuration ? Math.round(l.videoDuration / 60) : null,
          order: l.order,
          isFree: l.isFree,
          isPublished: l.isPublished,
          locked,
          requiredPackage: locked ? effectiveLessonTier({ packages }, l) : null,
        }
      }),
    }
  } catch (error) {
    console.error("Fetch course for learning error:", error)
    return null
  }
}

/**
 * Fetch other courses (for recommendations)
 */
export async function fetchOtherCourses(excludeCourseId: string): Promise<BrowseCourse[]> {
  try {
    await connectDB()

    // 2026-11-12: the player's "Discover more" offered, priced, programs the
    // learner already holds; like the home's Browse row (`notEnrolled`), any
    // program they have an enrollment on is left out.
    const viewer = await getCurrentUser()
    const heldIds = viewer ? await Enrollment.distinct("course", { user: viewer.id }) : []
    const courses = await Course.find({
      // _id: { $ne: excludeCourseId },
      _id: { $nin: [...heldIds, ...(isId(excludeCourseId) ? [excludeCourseId] : [])] },
      status: "published",
      ...PROGRAM_KIND_FILTER,
      ...ON_SALE_FILTER,
    })
      .populate("instructor", "firstName lastName avatarUrl role")
      .limit(6)
      .lean()

    return courses.map((course) => {
      const instructor = course.instructor as unknown as {
        _id: { toString(): string }
        firstName: string
        lastName: string
        avatarUrl: string
        role: string
      }
      const courseKind = courseKindOf(course)
      const credit = courseCredit(courseKind, instructor)
            
      return {
        id: course._id.toString(),
        title: course.title,
        slug: course.slug,
        description: course.description,
        shortDescription: course.shortDescription ?? null,
        thumbnailUrl: programArt(course),
        instructorId: instructor._id.toString(),
        instructorName: credit.name,
        instructorAvatarUrl: credit.avatarUrl,
        level: course.level as "beginner" | "intermediate" | "advanced",
        category: course.category || "",
        school: schoolSlugOf(course.school),
        pricing: course.pricing as "free" | "paid",
        price: course.price,
        listPrice: listPriceFromPackages(course.packages),
        tierCount: (course.packages ?? []).filter((p) => p.enabled).length,
        status: course.status,
        availableAt: course.availableAt ? course.availableAt.toISOString() : null,
        preEnrollEnabled: course.preEnrollEnabled ?? true,
        totalLessons: course.totalLessons || 0,
        totalDuration: course.totalDuration || 0,
        enrolledCount: course.enrolledCount || 0,
        rating: course.rating?.average || null,
        outcomes: (course.whatYouWillLearn ?? []).slice(0, 3),
        kind: courseKind,
        format: courseFormatOf({ kind: courseKind, format: course.format }),
        sellerName: sellerNameOf(courseKind, instructor),
        publishedAt: course.publishedAt ? course.publishedAt.toISOString() : null,
      }
    })
  } catch (error) {
    console.error("Fetch other courses error:", error)
    return []
  }
}

// ============================================================================
// MY COURSES (enrolled courses)
// ============================================================================

/**
 * Fetch user's enrolled courses — every status, most recently accessed first.
 */
export async function fetchMyEnrollments(): Promise<StudentEnrollment[]> {
  try {
    await connectDB()
    const user = await getAuthenticatedUser()

    // 2026-11-12: an enrollment whose course no longer exists threw below and
    // emptied My programs and the dashboard; such a row is left out.
    // const enrollments = await Enrollment.find({ user: user._id })
    const enrollments = (await Enrollment.find({ user: user._id })
      .populate({
        path: "course",
        select: "slug title thumbnailUrl kind format instructor totalLessons availableAt status packages examRequired school communityUrl",
        populate: {
          path: "instructor",
          select: "firstName lastName avatarUrl role instructorProfile.headline",
        },
      })
      .sort({ lastAccessedAt: -1 })
      .lean()).filter((e) => e.course)

    type PopulatedCourse = {
      _id: { toString(): string }
      slug: string
      title: string
      thumbnailUrl: string
      kind?: CourseKind | null
      format?: CourseFormat | null
      school?: string | null
      totalLessons?: number
      availableAt?: Date | null
      packages?: ICoursePackage[] | null
      examRequired?: boolean
      communityUrl?: string | null
      // 2026-11-12: null when the owner's account no longer exists.
      instructor: {
        _id: { toString(): string }
        firstName: string
        lastName: string
        avatarUrl: string | null
        role?: string
        instructorProfile?: { headline?: string | null }
      } | null
    }

    // One lesson read for every enrolled course (was one query per enrollment).
    const courseIds = enrollments.map((e) => (e.course as unknown as PopulatedCourse)._id.toString())
    const lessons = await Lesson.find({ course: { $in: courseIds } })
      .sort({ order: 1 })
      .select("_id course title order minPackageKey isFree isPublished type videoDuration sectionTitle")
      .lean()
    const lessonsByCourse = new Map<string, typeof lessons>()
    for (const lesson of lessons) {
      const key = lesson.course.toString()
      const list = lessonsByCourse.get(key)
      if (list) list.push(lesson)
      else lessonsByCourse.set(key, [lesson])
    }

    // Where the student stopped inside each resume video — one read for every enrollment.
    const resumeIds = enrollments.flatMap((e) => (e.lastAccessedLesson ? [e.lastAccessedLesson.toString()] : []))
    const watched = resumeIds.length
      ? await WatchProgress.find({ user: user._id, lesson: { $in: resumeIds } })
          .select("lesson currentTime duration completed")
          .lean()
      : []
    const watchByLesson = new Map(watched.map((w) => [w.lesson.toString(), w]))

    const cohortOf = await cohortsForEnrollments(
      enrollments.filter(
        (e) =>
          (e.status === "active" || e.status === "completed") &&
          courseKindOf(e.course as unknown as PopulatedCourse) === "program"
      )
    )
    // Each program's faculty for the learner's own plan (lib/teaching.ts).
    const facultyByCourse = await assignedFacultyFor(
      courseIds,
      new Map(enrollments.map((e) => [(e.course as unknown as PopulatedCourse)._id.toString(), e.packageKey]))
    )

    return enrollments.map((enrollment) => {
      const course = enrollment.course as unknown as PopulatedCourse
      const courseId = course._id.toString()
      const cohort = cohortOf.get(enrollment._id.toString()) ?? null
      const courseLessons = lessonsByCourse.get(courseId) ?? []
      const firstLesson = courseLessons[0]
      const packages = course.packages ?? []
      const packageKey = enrollment.packageKey ?? null
      const credit = courseCredit(courseKindOf(course), course.instructor)
      const resumeLessonId =
        enrollment.lastAccessedLesson?.toString() ?? firstLesson?._id.toString() ?? null

      // openLessons is `openPublishedLessonIds`'s own set (docs/go-patches-phase-3.md
      // R3) — published lessons the package opens, computed in memory from the
      // enrollment/course/lessons already loaded above via the same pure rules
      // `getCourseAccess`/`openPublishedLessonIds` run against the DB
      // (`courseAccessFromRows` / `openPublishedLessonIdsFromRows` in
      // lib/course-access.ts — the one implementation of the rule). That helper
      // reads null for a non-access-granting status
      // (pre_enrolled/expired/refunded/suspended/cancelled) or for course staff;
      // either way there's no per-enrollment access record to size the set
      // from, so fall back to the course's own published lessons.
      const access = courseAccessFromRows(enrollment, {
        _id: course._id,
        slug: course.slug,
        // instructor: course.instructor._id,
        instructor: course.instructor?._id ?? "",
        packages,
        format: course.format,
      })
      const openIds = access
        ? openPublishedLessonIdsFromRows(access, courseLessons)
        : new Set(courseLessons.filter((l) => l.isPublished).map((l) => l._id.toString()))
      // Completions inside that same live set — stored `progress` is only
      // rewritten on a completion, so it can't be scaled back into a count.
      const completedIds = new Set((enrollment.completedLessons ?? []).map((id) => id.toString()))
      const completedOpenLessons = [...openIds].filter((id) => completedIds.has(id)).length
      const entitlements = entitlementsFor({ packages, format: course.format }, { packageKey })
      // The hero's lesson and track: the open lessons in course order, and the resume lesson's place among them.
      const openInOrder = courseLessons.filter((l) => openIds.has(l._id.toString()))
      const resumeRow = courseLessons.find((l) => l._id.toString() === resumeLessonId)
      const resumeIndex = openInOrder.findIndex((l) => l._id.toString() === resumeLessonId)
      const watch = resumeLessonId && !completedIds.has(resumeLessonId) ? watchByLesson.get(resumeLessonId) : undefined
      // Past the first half-minute, with at least a minute still to play.
      const secondsLeft =
        watch && !watch.completed && watch.currentTime >= 30 && watch.duration - watch.currentTime >= 60
          ? Math.round(watch.duration - watch.currentTime)
          : null

      return {
        id: enrollment._id.toString(),
        courseId,
        courseTitle: course.title,
        courseThumbnail: programArt(course),
        format: courseFormatOf({ kind: courseKindOf(course), format: course.format }),
        instructorName: credit.name,
        instructorAvatarUrl: credit.avatarUrl,
        progress: enrollment.progress,
        totalLessons: course.totalLessons || 0,
        // Never opened: fall back to when it was created, not to "now" — a
        // program nobody has started must not outrank the one being studied in
        // "Continue learning".
        lastAccessedAt: (enrollment.lastAccessedAt ?? enrollment.createdAt ?? new Date()).toISOString(),
        status: enrollment.status,
        courseAvailableAt: course.availableAt ? new Date(course.availableAt).toISOString() : null,
        firstLessonId: firstLesson?._id.toString() || null,
        resumeLessonId,
        resumeLessonTitle: resumeRow?.title ?? null,
        packageKey,
        packageName: enrollment.packageName ?? null,
        // instructorId: course.instructor._id.toString(),
        // instructorHeadline: credit.academy ? null : course.instructor.instructorProfile?.headline || null,
        instructorId: course.instructor?._id.toString() ?? "",
        instructorHeadline: credit.academy ? null : course.instructor?.instructorProfile?.headline || null,
        instructorIsAcademy: credit.academy,
        faculty: facultyByCourse.get(courseId) ?? [],
        entitlements,
        explicitPackage: packageKey !== null && packages.some((p) => p.key === packageKey),
        openLessons: openIds.size,
        completedOpenLessons,
        // `markCourseComplete`'s exam gate, read from the rows loaded above.
        finalExamPending: !!course.examRequired && entitlements.certificate && !enrollment.examPassed,
        // The player lists every lesson in course order (`fetchCourseForLearning`); Finish renders on its last.
        lastLessonId: courseLessons[courseLessons.length - 1]?._id.toString() ?? null,
        resumeLesson: resumeRow
          ? {
              title: resumeRow.title,
              type: resumeRow.type,
              durationSec: resumeRow.type === "video" && resumeRow.videoDuration ? resumeRow.videoDuration : null,
              sectionTitle: resumeRow.sectionTitle || null,
              number: resumeIndex >= 0 ? resumeIndex + 1 : null,
              secondsLeft,
            }
          : null,
        lessonTrack: openInOrder.map((l) => completedIds.has(l._id.toString())),
        communityUrl: access ? safeWebUrl(course.communityUrl) : null,
        school: schoolSlugOf(course.school),
        cohortName: cohort?.name ?? null,
        basicEndsAt:
          cohort && packageKey === "basic"
            ? basicClassEndsAt(cohort.startsAt, enrolmentInstant(enrollment, null)).toISOString()
            : null,
      }
    })
  } catch (error) {
    console.error("Fetch my enrollments error:", error)
    return []
  }
}

// ============================================================================
// BOOKMARKS
// ============================================================================


/**
 * Fetch user's bookmarked courses
 */
export async function fetchMyBookmarks(): Promise<StudentBookmark[]> {
  try {
    await connectDB()
    const user = await getAuthenticatedUser()
    
    const bookmarks = await Bookmark.find({ user: user._id })
      .populate({
        path: "course",
        // 2026-11-12: only what can still be bought — a bookmarked marketplace
        // course (Coming soon) or legacy free course opened a 404 from its card.
        // match: { status: "published" },
        match: { status: "published", ...ON_SALE_FILTER, ...OPEN_KINDS_FILTER },
        select: "title thumbnailUrl instructor kind level pricing price rating enrolledCount school slug",
        populate: {
          path: "instructor",
          select: "firstName lastName avatarUrl role",
        },
      })
      .sort({ createdAt: -1 })
      .lean()
    
    return bookmarks
      .filter((b) => b.course !== null)
      .map((bookmark) => {
        const course = bookmark.course as unknown as {
          _id: { toString(): string }
          title: string
          thumbnailUrl: string
          school?: string | null
          slug: string
          kind?: CourseKind | null
          instructor: { firstName: string; lastName: string; avatarUrl: string | null; role?: string }
          level: string
          pricing: string
          price: number
          rating: { average: number }
          enrolledCount: number
        }

        return {
          id: bookmark._id.toString(),
          courseId: course._id.toString(),
          courseTitle: course.title,
          courseThumbnail: programArt(course),
          instructorName: courseCredit(courseKindOf(course), course.instructor).name,
          instructorAvatarUrl: courseCredit(courseKindOf(course), course.instructor).avatarUrl,
          level: course.level,
          pricing: course.pricing,
          price: course.price,
          rating: course.rating?.average || null,
          enrolledCount: course.enrolledCount || 0,
        }
      })
  } catch (error) {
    console.error("Fetch my bookmarks error:", error)
    return []
  }
}

/**
 * Toggle bookmark for a course
 */
export async function toggleCourseBookmark(courseId: string): Promise<{ success: boolean; isBookmarked: boolean }> {
  try {
    if (!isId(courseId)) return { success: false, isBookmarked: false }
    await connectDB()
    const user = await getAuthenticatedUser()
    
    const existing = await Bookmark.findOne({
      user: user._id,
      course: courseId,
    })
    
    if (existing) {
      await existing.deleteOne()
      return { success: true, isBookmarked: false }
    }
    
    await Bookmark.create({
      user: user._id,
      course: courseId,
    })
    
    return { success: true, isBookmarked: true }
  } catch (error) {
    // 2026-11-12: a second tab or a double tap created it first (unique
    // { user, course }): it is bookmarked, which is what this call wanted.
    if ((error as { code?: number } | null)?.code === 11000) return { success: true, isBookmarked: true }
    console.error("Toggle bookmark error:", error)
    return { success: false, isBookmarked: false }
  }
}

/**
 * Check if courses are bookmarked
 */
export async function checkCoursesBookmarked(courseIds: string[]): Promise<Record<string, boolean>> {
  try {
    await connectDB()
    const user = await getAuthenticatedUser()
    
    // 2026-11-12: only id strings reach the query (any value arrives from the browser).
    // const bookmarks = await Bookmark.find({
    //   user: user._id,
    //   course: { $in: courseIds },
    // }).select("course")
    const bookmarks = await Bookmark.find({
      user: user._id,
      course: { $in: courseIds.filter(isId).slice(0, 200) },
    }).select("course")
    
    const bookmarkedIds = new Set(bookmarks.map((b) => b.course.toString()))
    
    return courseIds.reduce(
      (acc, id) => {
        acc[id] = bookmarkedIds.has(id)
        return acc
      },
      {} as Record<string, boolean>
    )
  } catch (error) {
    console.error("Check bookmarks error:", error)
    return {}
  }
}

// ============================================================================
// LESSON COMPLETION
// ============================================================================

/**
 * Mark a lesson as completed
 */
export async function markLessonComplete(
  courseId: string,
  lessonId: string
): Promise<{ success: boolean; error?: string }> {
  "use server"
  try {
    // 2026-11-12: {"$ne": null} as the course id matched another enrollment of
    // the caller and rewrote its progress against an empty lesson set.
    if (!isId(courseId) || !isId(lessonId)) return { success: false, error: "Lesson not found" }
    await connectDB()
    const user = await getAuthenticatedUser()
    const { Lesson } = await import("@/lib/db/models")

    // Progress lives on an enrollment the student already has — this never
    // creates one (it used to, handing an active enrollment and full access on
    // any course to anyone who called the action).
    const enrollment = await Enrollment.findOne({
      user: user._id,
      course: courseId,
      status: { $in: ["active", "completed"] },
    })
    if (!enrollment) return { success: false, error: "Not enrolled in this course" }

    const lessonIds = (await Lesson.find({ course: courseId }).select("_id").lean()).map((l) => l._id.toString())
    if (!lessonIds.includes(lessonId)) return { success: false, error: "Lesson not found" }

    const access = await getCourseAccess(user._id.toString(), courseId)
    const locked = await lockedLessonIds(access)
    if (locked.has(lessonId)) return { success: false, error: "This lesson isn't included in your plan" }

    const newlyCompleted = !enrollment.completedLessons.some(
      (id: { toString(): string }) => id.toString() === lessonId
    )
    if (newlyCompleted) {
      // 2026-11-12: $addToSet, not $push — a double click or a second tab
      // stored the lesson twice, and the doubled count showed 100% early.
      // enrollment.completedLessons.push(new mongoose.Types.ObjectId(lessonId))
      ;(enrollment.completedLessons as mongoose.Types.Array<mongoose.Types.ObjectId>).addToSet(
        new mongoose.Types.ObjectId(lessonId)
      )
    }

    // Progress counts only the published lessons this package opens (docs/go-patches-phase-3.md R3).
    const open = access ? await openPublishedLessonIds(access) : new Set<string>()
    // Distinct ids: rows written twice before the fix above count once.
    // const done = enrollment.completedLessons.filter((id: { toString(): string }) => open.has(id.toString())).length
    const done = new Set(
      enrollment.completedLessons.map((id: { toString(): string }) => id.toString()).filter((id: string) => open.has(id))
    ).size
    enrollment.progress = open.size > 0 ? Math.min(100, Math.round((done / open.size) * 100)) : 0
    enrollment.lastAccessedAt = new Date()

    await enrollment.save()

    // Points for a published lesson this package opens, once per enrollment and lesson.
    if (newlyCompleted && open.has(lessonId)) {
      void awardPoints({
        userId: user._id,
        courseId,
        kind: "lesson_completed",
        points: POINTS.lesson_completed,
        key: pointKey.lesson(enrollment._id.toString(), lessonId),
      })
    }

    return { success: true }
  } catch (error) {
    console.error("Mark lesson complete error:", error)
    return { success: false }
  }
}

/**
 * Get completed lesson IDs for a course
 */
export async function getCompletedLessons(courseId: string): Promise<string[]> {
  try {
    if (!isId(courseId)) return []
    await connectDB()
    const user = await getAuthenticatedUser()
    
    const enrollment = await Enrollment.findOne({ user: user._id, course: courseId })
      .select("completedLessons")
      .lean()
    
    if (!enrollment) return []
    
    return enrollment.completedLessons.map((id: { toString(): string }) => id.toString())
  } catch (error) {
    console.error("Get completed lessons error:", error)
    return []
  }
}

/**
 * Mark a course as completed
 */
export async function markCourseComplete(
  courseId: string
): Promise<{ success: boolean; requiresExam?: boolean; error?: string }> {
  "use server"
  try {
    if (!isId(courseId)) return { success: false, error: "Course not found" }
    await connectDB()
    const user = await getAuthenticatedUser()

    // Never creates an enrollment (it used to hand a completed enrollment —
    // and so a certificate — to anyone who called this action).
    const enrollment = await Enrollment.findOne({
      user: user._id,
      course: courseId,
      status: { $in: ["active", "completed"] },
    })
    if (!enrollment) return { success: false, error: "Not enrolled in this course" }

    // CBT gate: when the course requires an exam, completion only happens
    // through a passing attempt (lib/actions/exams.ts) — unless the package has
    // no certificate, which completes on its lessons.
    const [course, access] = await Promise.all([
      Course.findById(courseId).select("examRequired").lean(),
      getCourseAccess(user._id.toString(), courseId),
    ])
    if (!access) return { success: false, error: "Course not found" }
    const examGates = !!course?.examRequired && access.entitlements.certificate

    // Finishing needs every published lesson the package opens — the same set
    // completeLesson counts — or a student could certify from the last lesson.
    const open = await openPublishedLessonIds(access)
    const completed = new Set(enrollment.completedLessons.map((id: { toString(): string }) => id.toString()))
    if (open.size === 0 || [...open].some((id) => !completed.has(id))) {
      return { success: false, error: "Finish all lessons first" }
    }

    enrollment.progress = 100
    enrollment.lastAccessedAt = new Date()
    if (examGates && !enrollment.examPassed) {
      await enrollment.save()
      return { success: true, requiresExam: true }
    }
    // Only the transition stamps the date: finishing again must never move it,
    // or /verify stops matching a certificate already downloaded.
    if (enrollment.status !== "completed") {
      enrollment.status = "completed"
      enrollment.completedAt = new Date()
    }
    // A completion and its certificate ID (when the package certifies) land together.
    await saveWithCertificateId(enrollment)

    return { success: true }
  } catch (error) {
    console.error("Mark course complete error:", error)
    return { success: false, error: "Failed to mark course complete" }
  }
}

// ============================================================================
// INSTRUCTOR PUBLIC PROFILE
// ============================================================================

export type InstructorPublicProfile = {
  id: string
  firstName: string
  lastName: string
  fullName: string
  avatarUrl: string | null
  bio: string | null
  headline: string | null
  expertise: string[]
  socialLinks: {
    twitter?: string
    linkedin?: string
    website?: string
  }
  totalStudents: number
  totalCourses: number
  createdAt: string
}

export type InstructorCourse = {
  id: string
  title: string
  thumbnailUrl: string | null
  level: "beginner" | "intermediate" | "advanced"
  pricing: "free" | "paid"
  price: number | null
  totalLessons: number
  enrolledCount: number
  rating: number | null
}

/**
 * Fetch instructor public profile by ID
 */
export async function fetchInstructorProfile(instructorId: string): Promise<InstructorPublicProfile | null> {
  try {
    // 2026-11-12: an operator object found the first user in the database.
    if (!isId(instructorId)) return null
    await connectDB()
    
    const instructor = await User.findById(instructorId)
      .select("firstName lastName avatarUrl bio role instructorProfile createdAt")
      .lean()
    
    if (!instructor) return null
    
    // Compute real counts from DB
    const [courseCount, studentCount] = await Promise.all([
      Course.countDocuments({ instructor: instructor._id, status: "published", ...PROGRAM_KIND_FILTER }),
      Enrollment.distinct("user", {
        course: { $in: await Course.find({ instructor: instructor._id }).distinct("_id") },
      }).then((ids) => ids.length),
    ])
    
    return {
      id: instructor._id.toString(),
      firstName: instructor.firstName,
      lastName: instructor.lastName || "",
      fullName: `${instructor.firstName} ${instructor.lastName || ""}`.trim(),
      avatarUrl: instructor.avatarUrl,
      bio: instructor.bio,
      headline: instructor.instructorProfile?.headline || null,
      expertise: instructor.instructorProfile?.expertise || [],
      socialLinks: instructor.instructorProfile?.socialLinks || {},
      totalStudents: studentCount,
      totalCourses: courseCount,
      createdAt: instructor.createdAt.toISOString(),
    }
  } catch (error) {
    console.error("Fetch instructor profile error:", error)
    return null
  }
}

/**
 * Fetch all published courses by an instructor
 */
export async function fetchInstructorPublicCourses(instructorId: string): Promise<InstructorCourse[]> {
  try {
    if (!isId(instructorId)) return []
    await connectDB()
    
    const courses = await Course.find({
      instructor: instructorId,
      status: "published",
      ...PROGRAM_KIND_FILTER,
      ...ON_SALE_FILTER,
    })
      .select("title thumbnailUrl level pricing price totalLessons enrolledCount rating school slug")
      .sort({ createdAt: -1 })
      .lean()

    return courses.map((course) => ({
      id: course._id.toString(),
      title: course.title,
      thumbnailUrl: programArt(course),
      level: course.level as "beginner" | "intermediate" | "advanced",
      pricing: course.pricing as "free" | "paid",
      price: course.price,
      totalLessons: course.totalLessons || 0,
      enrolledCount: course.enrolledCount || 0,
      rating: course.rating?.average || null,
    }))
  } catch (error) {
    console.error("Fetch instructor courses error:", error)
    return []
  }
}

/**
 * Fetch courses from an instructor that the current user is enrolled in
 */
export async function fetchEnrolledCoursesFromInstructor(instructorId: string): Promise<InstructorCourse[]> {
  try {
    if (!isId(instructorId)) return []
    await connectDB()
    const user = await getAuthenticatedUser()
    
    // Get user's enrollments
    const enrollments = await Enrollment.find({ user: user._id })
      .select("course")
      .lean()
    
    const enrolledCourseIds = enrollments.map((e) => e.course.toString())
    
    // Get courses from this instructor that user is enrolled in
    const courses = await Course.find({
      _id: { $in: enrolledCourseIds },
      instructor: instructorId,
    })
      .select("title thumbnailUrl level pricing price totalLessons enrolledCount rating school slug")
      .lean()

    return courses.map((course) => ({
      id: course._id.toString(),
      title: course.title,
      thumbnailUrl: programArt(course),
      level: course.level as "beginner" | "intermediate" | "advanced",
      pricing: course.pricing as "free" | "paid",
      price: course.price,
      totalLessons: course.totalLessons || 0,
      enrolledCount: course.enrolledCount || 0,
      rating: course.rating?.average || null,
    }))
  } catch (error) {
    console.error("Fetch enrolled courses from instructor error:", error)
    return []
  }
}

// ============================================================================
// FACULTY (spec §10) — /faculty, /faculty/[username], homepage teaser, nav
// ============================================================================

export type FacultyMember = {
  id: string
  /** Unique on User — the public URL key (`facultyHref`). */
  username: string
  name: string
  avatarUrl: string | null
  headline: string | null
  /** Area of specialization (spec §10). */
  specialization: string | null
  expertise: string[]
  /** ISO 3166-1 alpha-2; print it with `countryName`. */
  country: string | null
  featured: boolean
  /** Published programs they teach — at least 1, or they aren't faculty. */
  courseCount: number
}

export type FacultyProfile = FacultyMember & {
  bio: string | null
  experience: string | null
  credentials: string[]
  /** Only safe http(s) addresses; anything else stored reads as null. */
  socialLinks: { website: string | null; linkedin: string | null; twitter: string | null }
  /** "since October 2026" once the WMA Faculty credential is issued. */
  facultySince: string | null
}

const FACULTY_FIELDS = "username firstName lastName avatarUrl bio country instructorProfile"

type FacultyUserDoc = {
  _id: { toString(): string }
  username: string
  firstName: string
  lastName?: string | null
  avatarUrl?: string | null
  country?: string | null
  instructorProfile?: {
    headline?: string | null
    specialization?: string | null
    expertise?: string[] | null
    featured?: boolean | null
    credential?: { issuedAt?: Date | null } | null
  } | null
}

/**
 * Published-program count per instructor id — the course half of "who is
 * faculty" (role INSTRUCTOR or ADMIN is the other half, applied by each caller).
 */
async function publishedCourseCounts(): Promise<Map<string, number>> {
  const rows = await Course.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    // A published course with no instructor (a non-Mongoose writer) must not take the whole directory down.
    // Faculty teach school programs — a marketplace or New Economy course makes no one faculty.
    { $match: { status: "published", instructor: { $type: "objectId" }, ...PROGRAM_KIND_FILTER } },
    { $group: { _id: "$instructor", count: { $sum: 1 } } },
  ])
  return new Map(rows.map((row) => [row._id.toString(), row.count]))
}

function toFacultyMember(user: FacultyUserDoc, courseCount: number): FacultyMember {
  const profile = user.instructorProfile
  return {
    id: user._id.toString(),
    username: user.username,
    name: `${user.firstName} ${user.lastName ?? ""}`.trim(),
    avatarUrl: user.avatarUrl ?? null,
    headline: profile?.headline?.trim() || null,
    specialization: profile?.specialization?.trim() || null,
    expertise: profile?.expertise ?? [],
    country: isCountryCode(user.country) ? user.country : null,
    featured: profile?.featured ?? false,
    courseCount,
  }
}

/** Every faculty member — featured first, then most students, then by name. */
export async function fetchFaculty(): Promise<FacultyMember[]> {
  try {
    await connectDB()
    const counts = await publishedCourseCounts()
    if (counts.size === 0) return []

    const users = await User.find({ _id: { $in: Array.from(counts.keys()) }, role: { $in: [...FACULTY_ROLES] } })
      .select(FACULTY_FIELDS)
      .lean()

    return users
      .sort(
        (a, b) =>
          Number(b.instructorProfile?.featured ?? false) - Number(a.instructorProfile?.featured ?? false) ||
          (b.instructorProfile?.totalStudents ?? 0) - (a.instructorProfile?.totalStudents ?? 0) ||
          `${a.firstName} ${a.lastName ?? ""}`.localeCompare(`${b.firstName} ${b.lastName ?? ""}`)
      )
      .map((user) => toFacultyMember(user, counts.get(user._id.toString()) ?? 0))
  } catch (error) {
    console.error("Fetch faculty error:", error)
    return []
  }
}

/**
 * One public faculty profile by username. null — so the page 404s — for
 * unknown usernames, students, and instructors with no published program.
 */
export async function fetchFacultyProfile(username: string): Promise<FacultyProfile | null> {
  try {
    if (typeof username !== "string" || username.length === 0 || username.length > 100) return null
    await connectDB()

    const user = await User.findOne({ username, role: { $in: [...FACULTY_ROLES] } })
      .select(FACULTY_FIELDS)
      .lean()
    if (!user) return null

    const courseCount = await Course.countDocuments({ instructor: user._id, status: "published", ...PROGRAM_KIND_FILTER })
    if (courseCount === 0) return null

    const profile = user.instructorProfile
    return {
      ...toFacultyMember(user, courseCount),
      bio: user.bio?.trim() || null,
      experience: profile?.experience?.trim() || null,
      credentials: profile?.credentials ?? [],
      socialLinks: {
        website: safeWebUrl(profile?.socialLinks?.website),
        linkedin: safeWebUrl(profile?.socialLinks?.linkedin),
        twitter: safeWebUrl(profile?.socialLinks?.twitter),
      },
      facultySince: profile?.credential?.issuedAt ? facultySinceLabel(profile.credential.issuedAt) : null,
    }
  } catch (error) {
    console.error("Fetch faculty profile error:", error)
    return null
  }
}

/** How many faculty members exist — the marketing layout shows "Faculty" links only when this is > 0. */
export async function fetchFacultyCount(): Promise<number> {
  try {
    await connectDB()
    const counts = await publishedCourseCounts()
    if (counts.size === 0) return 0
    return await User.countDocuments({ _id: { $in: Array.from(counts.keys()) }, role: { $in: [...FACULTY_ROLES] } })
  } catch (error) {
    console.error("Fetch faculty count error:", error)
    return 0
  }
}

/** A user's faculty URL key, or null when they aren't faculty — so a /faculty link is only offered when it resolves. */
export async function fetchFacultyUsername(userId: string): Promise<string | null> {
  try {
    if (!mongoose.isValidObjectId(userId)) return null
    await connectDB()
    const user = await User.findOne({ _id: userId, role: { $in: [...FACULTY_ROLES] } })
      .select("username")
      .lean()
    if (!user) return null
    const teaches = await Course.exists({ instructor: user._id, status: "published", ...PROGRAM_KIND_FILTER })
    return teaches ? user.username : null
  } catch (error) {
    console.error("Fetch faculty username error:", error)
    return null
  }
}
