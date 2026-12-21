"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import type mongoose from "mongoose"
import { Types } from "mongoose"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import {
  Enrollment,
  Course,
  Lesson,
  User,
  ICourse,
  type CourseKind,
  type CourseReviewStatus,
  type ICoursePackage,
  type ICourseProductFile,
  type PackageKey,
} from "@/lib/db/models"
import { notifyUsers } from "@/lib/notify"
import { REVIEW_CHECKS } from "@/lib/review-checks"
import { uploadThumbnail, deleteFromCloudinary } from "@/lib/cloudinary"
import type { CourseLevel, CoursePricing, CourseStatus } from "@/lib/types"
import { getCurrentUser } from "@/lib/auth"
import { taughtCourseIds, teachesCourse } from "@/lib/teaching"
import { SCHOOL_BY_SLUG, isSchoolSlug, schoolSlugOf, type SchoolSlug } from "@/lib/schools"
import {
  canAccessLesson,
  PACKAGE_LABEL,
  PROGRAM_PRICE_LIST,
  PROGRAM_PRICE_LIST_LINE,
  PROGRAM_REGULAR_PRICE,
  isOnSale,
  isPackageKey,
  pricingFromPackages,
} from "@/lib/entitlements"
import { courseKindOf } from "@/lib/course-kind"
import {
  COURSE_FORMATS,
  MAX_PRODUCT_BYTES,
  PRODUCT_MIME,
  courseFormatOf,
  isFileFormat,
  type CourseFormat,
  type ProductFileValue,
} from "@/lib/course-format"
import { productKeyPrefix } from "@/lib/r2"
import { safeWebUrl } from "@/lib/faculty"
import { appUrl } from "@/lib/app-url"
import { referralPath } from "@/lib/referral-link"
import { ensureReferralCode } from "@/lib/referrals"
import { sellerSplitNote } from "@/lib/marketplace"
import { marketplaceShares, type MarketplaceShares } from "@/lib/marketplace-shares"
import { creatorPublishRefusal, requestCourseReview, requestLiveCourseReview } from "@/lib/course-review"
import { courseDeletionRefusal, deleteCourseAndContent, isLiveOnWebsite } from "@/lib/course-deletion"
import { lessonVideoUrlError } from "@/lib/lesson-video"

const PackageSchema = z
  .object({
    key: z.enum(["basic", "standard", "executive"]),
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(60, "Name must be 60 characters or less"),
    tagline: z.string().trim().max(120).default(""),
    price: z.number({ error: "Enter a price in whole dollars" }).int("Price must be whole dollars").min(0, "Price can't be negative").max(100000, "Price can't exceed $100,000"),
    // The pre-discount price, shown struck through. Display only: checkout charges `price`.
    listPrice: z
      .number({ error: "Enter the original price in whole dollars" })
      .int("Original price must be whole dollars")
      .min(0, "Original price can't be negative")
      .max(1_000_000, "Original price can't exceed $1,000,000")
      .nullable()
      .default(null),
    duration: z
      .string()
      .trim()
      .max(40, "Duration must be 40 characters or less")
      .nullable()
      .default(null)
      .transform((v) => (v === "" ? null : v)),
    features: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
    highlight: z.boolean().default(false),
    ctaLabel: z.string().trim().max(40).nullable().default(null),
    enabled: z.boolean().default(true),
    entitlements: z.object({
      liveClasses: z.boolean(), instructorQa: z.boolean(), assignments: z.boolean(),
      certificate: z.boolean(), mentorship: z.boolean(), prioritySupport: z.boolean(),
      recordings: z.boolean().default(false),
    }),
  })
  .refine((p) => p.listPrice === null || p.listPrice > p.price, {
    message: "Original price must be higher than the price",
    path: ["listPrice"],
  })
const PackagesSchema = z
  .array(PackageSchema)
  .max(3)
  .refine((arr) => new Set(arr.map((p) => p.key)).size === arr.length, "Plan keys must be unique")
  .refine((arr) => arr.filter((p) => p.highlight).length <= 1, "Only one plan can be highlighted")
  .superRefine((arr, ctx) => {
    // A $0 tier only works alone: next to paid tiers it turns Course.pricing
    // "free", which the mobile app reads as "enrol without paying".
    if (arr.filter((p) => p.enabled).length < 2) return
    arr.forEach((p, i) => {
      if (p.enabled && p.price === 0) {
        ctx.addIssue({
          code: "custom",
          path: [i, "price"],
          message: "A free tier only works as a program's single plan — set a price or disable the other tiers",
        })
      }
    })
  })

/**
 * Reads and validates the `packages` form field shared by createCourse/updateCourse.
 * Absent field → untouched (editor doesn't send it yet). Present but invalid →
 * fieldErrors.packages set, packages stays null so the caller keeps existing data.
 */
function parsePackages(
  formData: FormData,
  fieldErrors: Record<string, string>
): ICoursePackage[] | null {
  const raw = formData.get("packages")
  if (typeof raw !== "string" || raw === "") return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    fieldErrors.packages = "Plans could not be read"
    return null
  }

  const result = PackagesSchema.safeParse(parsed)
  if (!result.success) {
    const issue = result.error.issues[0]
    const index = typeof issue?.path[0] === "number" ? issue.path[0] : null
    const row = index !== null && Array.isArray(parsed) ? (parsed[index] as { key?: unknown } | undefined) : undefined
    const tier = row && isPackageKey(row.key) ? `${PACKAGE_LABEL[row.key]} plan: ` : ""
    fieldErrors.packages = `${tier}${issue?.message ?? "Invalid plans"}`
    return null
  }

  return result.data
}

/** Keys of the tiers a course actually sells (enabled packages). */
function soldTierKeys(packages: ReadonlyArray<{ key: PackageKey; enabled: boolean }> | null | undefined): Set<PackageKey> {
  return new Set((packages ?? []).filter((p) => p.enabled).map((p) => p.key))
}

/** A lesson tier outside the sold set gates nothing — store null (every enrolment). */
function lessonTier(raw: unknown, sold: Set<PackageKey>): PackageKey | null {
  return isPackageKey(raw) && sold.has(raw) ? raw : null
}

// ---- Types for form state ----
export type CourseFormState = {
  success: boolean
  error: string | null
  fieldErrors: Record<string, string>
}

/**
 * A seller's own link to a published marketplace course: the course page with
 * their referral code (owner, 2026-10-05). Sales through it pay the seller the
 * larger share; `note` says so.
 */
export type SellerShareLink = { url: string; note: string }

// ---- Types for instructor courses ----
export type InstructorCourseItem = {
  id: string
  slug: string
  kind: CourseKind
  reviewStatus: CourseReviewStatus
  /** The seller's own link — published marketplace courses of an approved seller only. */
  share: SellerShareLink | null
  title: string
  thumbnailUrl: string | null
  status: string
  level: string
  pricing: string
  price: number | null
  totalLessons: number
  totalDuration: number
  enrolledCount: number
  rating: number | null
  createdAt: string
}


// ---- Generate slug from title ----
function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)+/g, "")
    + "-" + Date.now().toString(36)
}

// ---- Get authenticated instructor (role-gated since the application flow shipped) ----
/**
 * Faculty (INSTRUCTOR/ADMIN), or an approved marketplace seller — a USER
 * whose `sellerStatus` is "approved" (owner, 2026-10-05; never a role
 * change). Sellers are confined by `courseScope` to their own marketplace
 * courses and by the status rules in createCourse/updateCourse.
 */
async function getAuthenticatedInstructor() {
  const authUser = await getCurrentUser()

  if (!authUser) {
    throw new Error("Not authenticated")
  }

  await connectDB()
  const instructor = await User.findById(authUser.id)

  if (!instructor) {
    throw new Error("User not found in database")
  }

  if (instructor.role !== "INSTRUCTOR" && instructor.role !== "ADMIN" && instructor.sellerStatus !== "approved") {
    throw new Error("Instructor access required — apply at /dashboard/become-instructor")
  }

  return instructor
}

/** An approved seller without a faculty role (getAuthenticatedInstructor admitted them as a seller). */
function isSellerOnly(user: { role?: string }): boolean {
  return user.role !== "INSTRUCTOR" && user.role !== "ADMIN"
}

/**
 * Which courses this user may touch. ADMINs manage the whole catalogue (the
 * admin portal reuses these actions); instructors only their own courses;
 * sellers only their own marketplace courses.
 */
function courseScope(user: { role?: string; _id: unknown }): mongoose.QueryFilter<ICourse> {
  if (user.role === "ADMIN") return {}
  if (isSellerOnly(user)) return { instructor: user._id, kind: "marketplace" } as mongoose.QueryFilter<ICourse>
  return { instructor: user._id } as mongoose.QueryFilter<ICourse>
}

/**
 * The editor's marketplace fields. `kind` is honoured for faculty only —
 * sellers always write "marketplace". `communityUrl` is the class community
 * (WhatsApp, Telegram, Discord…): http(s), ≤ 500 characters, "" clears it.
 */
const PRODUCT_FILE_ERROR = "Upload your file again"
const ProductFileSchema = z.object(
  {
    key: z.string({ error: PRODUCT_FILE_ERROR }).min(1, PRODUCT_FILE_ERROR).max(300, PRODUCT_FILE_ERROR),
    filename: z.string({ error: PRODUCT_FILE_ERROR }).trim().min(1, PRODUCT_FILE_ERROR).max(200, PRODUCT_FILE_ERROR),
    mimeType: z.string({ error: PRODUCT_FILE_ERROR }).refine((m) => Object.hasOwn(PRODUCT_MIME, m), PRODUCT_FILE_ERROR),
    sizeBytes: z
      .number({ error: PRODUCT_FILE_ERROR })
      .int(PRODUCT_FILE_ERROR)
      .min(1, PRODUCT_FILE_ERROR)
      .max(MAX_PRODUCT_BYTES, PRODUCT_FILE_ERROR),
  },
  { error: PRODUCT_FILE_ERROR }
)

const CourseExtrasSchema = z.object({
  kind: z.enum(["program", "marketplace", "new-economy"]).nullable(),
  format: z.enum(COURSE_FORMATS).nullable(),
  productFile: ProductFileSchema.nullable(),
  communityUrl: z
    .string()
    .trim()
    .max(500, "Community link must be 500 characters or less")
    .transform((v) => v || null)
    .refine((v) => v === null || safeWebUrl(v) !== null, "Community link must be a full http(s):// address")
    .nullable(),
  submitForReview: z.boolean(),
})

function parseExtras(
  formData: FormData,
  fieldErrors: Record<string, string>
): {
  kind: CourseKind | null
  format: CourseFormat | null
  productFile: ProductFileValue | null
  communityUrl: string | null
  submitForReview: boolean
} {
  const kind = formData.get("kind")
  const format = formData.get("format")
  const productFileRaw = formData.get("productFile")
  const communityUrl = formData.get("communityUrl")
  let productFile: unknown = null
  if (typeof productFileRaw === "string" && productFileRaw !== "" && productFileRaw !== "null") {
    try {
      productFile = JSON.parse(productFileRaw)
    } catch {
      productFile = "unreadable" // fails the schema
    }
  }
  const result = CourseExtrasSchema.safeParse({
    kind: typeof kind === "string" && kind !== "" ? kind : null,
    format: typeof format === "string" && format !== "" ? format : null,
    productFile,
    communityUrl: typeof communityUrl === "string" ? communityUrl : null,
    submitForReview: formData.get("submitForReview") === "true",
  })
  if (!result.success) {
    const issue = result.error.issues[0]
    const field = issue?.path[0]
    fieldErrors[field === "kind" || field === "format" || field === "productFile" ? field : "communityUrl"] =
      issue?.message ?? "Invalid course settings"
    return { kind: null, format: null, productFile: null, communityUrl: null, submitForReview: false }
  }
  return { ...result.data, communityUrl: result.data.communityUrl ?? null }
}

/**
 * The format and product file a save writes. Marketplace only: any other kind
 * stores neither. The family (lessons vs one file) locks at first publish, a
 * lesson format never keeps a file, and a file format takes only a key inside
 * the saving user's own folder or the course's current key (so an unchanged
 * save keeps its file and upload date).
 */
function resolveProduct(input: {
  kind: CourseKind
  extras: { format: CourseFormat | null; productFile: ProductFileValue | null }
  existing: { kind?: CourseKind | null; format?: CourseFormat | null; publishedAt?: Date | null; productFile?: ICourseProductFile | null } | null
  actingUserId: string
  sentProductFile: boolean
}): { format: CourseFormat | null; productFile: ICourseProductFile | null } | { field: string; error: string } {
  const { kind, extras, existing, actingUserId, sentProductFile } = input
  // A published template or guide stays a marketplace file product: leaving the
  // kind would null its format and file and strand the buyers who hold it.
  if (kind !== "marketplace" && existing?.publishedAt && existing.kind === "marketplace" && isFileFormat(existing.format)) {
    return { field: "kind", error: "A published template or guide can't change kind — its buyers hold the file" }
  }
  if (kind !== "marketplace") return { format: null, productFile: null }

  const format: CourseFormat = extras.format ?? courseFormatOf({ kind, format: existing?.format }) ?? "course"
  if (existing?.publishedAt && isFileFormat(existing.format) !== isFileFormat(format)) {
    return { field: "format", error: "A published course can't switch between lessons and a downloadable file" }
  }
  if (!isFileFormat(format)) return { format, productFile: null }

  const incoming = sentProductFile ? extras.productFile : (existing?.productFile ?? null)
  if (!incoming) return { format, productFile: null }
  const { key, filename, mimeType, sizeBytes } = incoming
  if (existing?.productFile && key === existing.productFile.key) {
    return { format, productFile: { key, filename, mimeType, sizeBytes, uploadedAt: existing.productFile.uploadedAt } }
  }
  if (key.startsWith(productKeyPrefix(actingUserId)) && !key.includes("..")) {
    return { format, productFile: { key, filename, mimeType, sizeBytes, uploadedAt: new Date() } }
  }
  return { field: "productFile", error: PRODUCT_FILE_ERROR }
}

/** How many lessons the editor sent (the review gate needs at least one). */
function lessonCount(raw: string | null): number | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.length : null
  } catch {
    return null
  }
}

/** New Economy courses sit outside the schools. */
const NEW_ECONOMY_CATEGORY = "New Economy"

/** A seller's link to one course, with their referral code. */
function shareLink(slug: string, code: string, shares: MarketplaceShares): SellerShareLink {
  return {
    url: appUrl(referralPath(`/programs/${slug}`, code)),
    note: sellerSplitNote(shares.ownLink, shares.academy),
  }
}

/** The seller's code, minted on first use; null if minting fails (the link is a convenience, never a blocker). */
async function sellerCode(userId: string): Promise<string | null> {
  try {
    return await ensureReferralCode(userId)
  } catch (error) {
    console.error("Seller referral code error:", error)
    return null
  }
}

/** Statuses a non-admin may write. Suspend/close/archive are admin verbs. */
const INSTRUCTOR_STATUSES: CourseStatus[] = ["draft", "published"]

/**
 * Where the editor returns after save. Whitelisted — the value rides the form
 * as a hidden field, so never redirect to arbitrary input.
 */
function editorReturnPath(formData: FormData): string {
  const raw = formData.get("returnTo")
  return raw === "/admin/courses" ? "/admin/courses" : "/instructor/courses"
}

/** "" clears the schedule; anything else must parse as a real date. */
function parseAvailableAt(raw: FormDataEntryValue | null): Date | null | "invalid" {
  if (typeof raw !== "string" || raw.trim() === "") return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? "invalid" : date
}

function parseStringArray(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string" || !raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim())
      : []
  } catch {
    return []
  }
}

// ---- Fetch Instructor Courses ----
export async function fetchInstructorCourses(): Promise<InstructorCourseItem[]> {
  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()
    
    const courses = await Course.find({ instructor: instructor._id })
      .sort({ createdAt: -1 })
      .lean()

    // A seller's live marketplace courses each get their own link.
    const sellable = (c: (typeof courses)[number]) => courseKindOf(c) === "marketplace" && c.status === "published"
    const code =
      isSellerOnly(instructor) && courses.some(sellable) ? await sellerCode(instructor._id.toString()) : null
    const shares = code ? await marketplaceShares() : null

    return courses.map((course) => ({
      id: course._id.toString(),
      slug: course.slug,
      kind: courseKindOf(course),
      reviewStatus: course.review?.status ?? "none",
      share: code && shares && sellable(course) ? shareLink(course.slug, code, shares) : null,
      title: course.title,
      thumbnailUrl: course.thumbnailUrl,
      status: course.status,
      level: course.level,
      pricing: course.pricing,
      price: course.price,
      totalLessons: course.totalLessons || 0,
      totalDuration: course.totalDuration || 0,
      enrolledCount: course.enrolledCount || 0,
      rating: course.rating?.average || null,
      createdAt: course.createdAt.toISOString(),
    }))
  } catch (error) {
    console.error("Fetch instructor courses error:", error)
    return []
  }
}

// ---- Programs you teach (assigned by an admin, owned by someone else) ----
export type TaughtProgramItem = {
  id: string
  title: string
  thumbnailUrl: string | null
  schoolName: string | null
  status: string
  enrolledCount: number
}

/**
 * My Courses' "Programs you teach": programs an admin assigned the caller to
 * teach that they don't own (lib/teaching.ts). Teaching links only — no
 * editor, price or earnings. Faculty only; archived programs are left out.
 */
export async function fetchTaughtPrograms(): Promise<TaughtProgramItem[]> {
  try {
    const user = await getCurrentUser()
    if (!user) return []
    await connectDB()
    const ids = await taughtCourseIds(user)
    if (ids.length === 0) return []
    const courses = await Course.find({ _id: { $in: ids }, instructor: { $ne: user.id }, status: { $ne: "archived" } })
      .select("title thumbnailUrl school status enrolledCount")
      .sort({ title: 1 })
      .lean()
    return courses.map((c) => {
      const school = schoolSlugOf(c.school)
      return {
        id: c._id.toString(),
        title: c.title,
        thumbnailUrl: c.thumbnailUrl ?? null,
        schoolName: school ? SCHOOL_BY_SLUG[school].short : null,
        status: c.status,
        enrolledCount: c.enrolledCount || 0,
      }
    })
  } catch (error) {
    console.error("Fetch taught programs error:", error)
    return []
  }
}

// ---- Fetch Single Course for Editing ----
export async function fetchCourseForEdit(courseId: string) {
  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()
    // An object id ({"$ne": null}) would match one own course here and then every
    // course's lessons below.
    if (typeof courseId !== "string" || !/^[a-f0-9]{24}$/i.test(courseId)) return null

    const course = await Course.findOne({
      _id: courseId,
      ...courseScope(instructor),
    }).lean()

    if (!course) return null

    const lessons = await Lesson.find({ course: courseId })
      .sort({ order: 1 })
      .lean()

    const kind = courseKindOf(course)
    // "Your link" — only the seller's own live marketplace course.
    const ownLive =
      isSellerOnly(instructor) &&
      kind === "marketplace" &&
      course.status === "published" &&
      course.instructor.toString() === instructor._id.toString()
    const code = ownLive ? await sellerCode(instructor._id.toString()) : null
    // 2026-11-12: the editor's student preview credits the course's owner, not
    // whoever opened it (an admin editing a program saw their own name there).
    const ownerRow =
      course.instructor.toString() === instructor._id.toString()
        ? instructor
        : await User.findById(course.instructor).select("role firstName lastName avatarUrl").lean()

    return {
      course: {
        id: course._id.toString(),
        kind,
        owner: ownerRow
          ? {
              role: ownerRow.role ?? null,
              firstName: ownerRow.firstName ?? "",
              lastName: ownerRow.lastName ?? "",
              avatarUrl: ownerRow.avatarUrl ?? null,
            }
          : null,
        communityUrl: course.communityUrl ?? null,
        format: courseFormatOf(course),
        productFile: course.productFile
          ? {
              key: course.productFile.key,
              filename: course.productFile.filename,
              mimeType: course.productFile.mimeType,
              sizeBytes: course.productFile.sizeBytes,
            }
          : null,
        formatLocked: Boolean(course.publishedAt),
        review: {
          status: (course.review?.status ?? "none") as CourseReviewStatus,
          submittedAt: course.review?.submittedAt ? course.review.submittedAt.toISOString() : null,
          reviewedAt: course.review?.reviewedAt ? course.review.reviewedAt.toISOString() : null,
          note: course.review?.note ?? null,
          checks: REVIEW_CHECKS.map((key) => ({
            key,
            status: course.review?.checks?.[key]?.status ?? null,
            note: course.review?.checks?.[key]?.note ?? null,
          })),
        },
        share: code ? shareLink(course.slug, code, await marketplaceShares()) : null,
        title: course.title,
        description: course.description,
        shortDescription: course.shortDescription ?? "",
        thumbnailUrl: course.thumbnailUrl,
        level: course.level as CourseLevel,
        pricing: course.pricing as CoursePricing,
        price: course.price,
        status: course.status as CourseStatus,
        category: course.category ?? "",
        school: schoolSlugOf(course.school),
        whatYouWillLearn: course.whatYouWillLearn ?? [],
        requirements: course.requirements ?? [],
        targetAudience: course.targetAudience ?? [],
        availableAt: course.availableAt ? course.availableAt.toISOString() : null,
        preEnrollEnabled: course.preEnrollEnabled ?? true,
        packages: (course.packages ?? []).map(
          (p): ICoursePackage => ({
            key: p.key,
            name: p.name,
            tagline: p.tagline ?? "",
            price: p.price,
            listPrice: p.listPrice ?? null,
            duration: p.duration ?? null,
            features: p.features ?? [],
            highlight: Boolean(p.highlight),
            ctaLabel: p.ctaLabel ?? null,
            enabled: p.enabled !== false,
            entitlements: {
              liveClasses: Boolean(p.entitlements?.liveClasses),
              instructorQa: Boolean(p.entitlements?.instructorQa),
              assignments: Boolean(p.entitlements?.assignments),
              certificate: Boolean(p.entitlements?.certificate),
              mentorship: Boolean(p.entitlements?.mentorship),
              prioritySupport: Boolean(p.entitlements?.prioritySupport),
              recordings: Boolean(p.entitlements?.recordings),
            },
          })
        ),
      },
      lessons: lessons.map((l) => ({
        id: l._id.toString(),
        title: l.title,
        description: l.description,
        type: l.type,
        videoUrl: l.videoUrl,
        content: l.content,
        thumbnailUrl: l.videoThumbnailUrl || "",
        duration: l.videoDuration ?? null,
        isFree: l.isFree,
        minPackageKey: l.minPackageKey ?? null,
      })),
    }
  } catch (error) {
    console.error("Fetch course for edit error:", error)
    return null
  }
}

/**
 * Price fields for a save. Every course is paid (isOnSale; owner,
 * 2026-11-03): a posted "free" is ignored. A school program prices from its
 * packages when they are sent (the cheapest enabled tier), and every plan
 * sells at the Academy's price list with its regular price struck through,
 * whatever was posted (PROGRAM_PRICE_LIST and PROGRAM_REGULAR_PRICE).
 * Marketplace and New Economy courses sell at ONE price (owner, 2026-10-05),
 * so they carry no ladder. The caller refuses a result that isn't on sale.
 */
function coursePricing(
  kind: CourseKind,
  price: string,
  packages: ICoursePackage[] | null
): { pricing: CoursePricing; price: number; packages?: ICoursePackage[] } {
  const scalar = { pricing: "paid" as const, price: parseFloat(price) }
  if (kind !== "program") return { ...scalar, packages: [] }
  const listed = packages?.map((p) => ({ ...p, price: PROGRAM_PRICE_LIST[p.key], listPrice: PROGRAM_REGULAR_PRICE[p.key] }))
  const override = listed ? pricingFromPackages(listed) : null
  return {
    ...scalar,
    ...(listed ? { packages: listed } : {}),
    ...(override ? { pricing: override.pricing, price: override.price } : {}),
  }
}

/**
 * A school program sells only through its plans at the price list, so one
 * with no plan turned on can't be saved — no course is free. Null when the
 * plans weren't posted (an older editor tab): the stored ladder is left alone.
 */
function programPriceRefusal(kind: CourseKind, packages: ICoursePackage[] | null): string | null {
  if (kind !== "program" || packages === null) return null
  if (packages.some((p) => p.enabled)) return null
  return `Academy programs sell through their plans at the price list (${PROGRAM_PRICE_LIST_LINE}). Turn on at least one plan.`
}

/** What a save that isn't on sale is told: a single-price course needs a price. */
const PRICE_REQUIRED = "Enter a price. Every course on the Academy is paid."

/** School and category: the school's for programs and marketplace topics; none for New Economy. */
function courseHome(kind: CourseKind, school: string): { school: SchoolSlug | null; category: string } {
  if (kind === "new-economy") return { school: null, category: NEW_ECONOMY_CATEGORY }
  const slug = school as SchoolSlug
  return { school: slug, category: SCHOOL_BY_SLUG[slug].short }
}

/** How the review queue names a seller. */
function sellerOf(user: { _id: { toString(): string }; firstName?: string | null; lastName?: string | null; avatarUrl?: string | null }) {
  return {
    id: user._id.toString(),
    name: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "A Marketplace Creator",
    avatarUrl: user.avatarUrl ?? null,
  }
}

// ---- Create Course ----
export async function createCourse(
  _prevState: CourseFormState,
  formData: FormData
): Promise<CourseFormState> {
  const title = formData.get("title") as string
  const description = formData.get("description") as string
  const shortDescription = (formData.get("shortDescription") as string) || ""
  const thumbnailUrl = formData.get("thumbnailUrl") as string
  const level = formData.get("level") as CourseLevel
  const price = formData.get("price") as string
  const status = formData.get("status") as CourseStatus
  const school = formData.get("school") as SchoolSlug
  const lessonsJson = formData.get("lessons") as string
  const whatYouWillLearn = parseStringArray(formData.get("whatYouWillLearn"))
  const requirements = parseStringArray(formData.get("requirements"))
  const targetAudience = parseStringArray(formData.get("targetAudience"))
  const availableAt = parseAvailableAt(formData.get("availableAt"))
  const preEnrollEnabled = formData.get("preEnrollEnabled") !== "false"

  // Validate
  const fieldErrors: Record<string, string> = {}
  const packages = parsePackages(formData, fieldErrors)
  const extras = parseExtras(formData, fieldErrors)
  const sentLessons = lessonCount(lessonsJson)

  if (!title || title.trim().length < 3) {
    fieldErrors.title = "Title must be at least 3 characters"
  }
  if (!description || description.trim().length < 10) {
    fieldErrors.description = "Description must be at least 10 characters"
  }
  if (!level) {
    fieldErrors.level = "Please select a level"
  }
  // New Economy courses sit outside the schools; every other kind needs one.
  if (!isSchoolSlug(school) && extras.kind !== "new-economy") {
    fieldErrors.school = "Choose a school"
  }
  if (extras.submitForReview && !sentLessons && !isFileFormat(extras.format)) {
    fieldErrors.lessons = "Add at least one lesson before submitting for review"
  }
  // Every course is paid. A program whose plans were posted is priced by them
  // (programPriceRefusal below); any other course needs its own price.
  if (!(extras.kind === "program" && packages !== null) && !(parseFloat(price) > 0)) {
    fieldErrors.price = PRICE_REQUIRED
  }
  if (availableAt === "invalid") {
    fieldErrors.availableAt = "Availability date could not be read"
  }
  if (shortDescription.length > 200) {
    fieldErrors.shortDescription = "Short description must be 200 characters or less"
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { success: false, error: null, fieldErrors }
  }

  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    const requestedStatus = status || "draft"
    const seller = isSellerOnly(instructor)
    if (seller) {
      // A seller's course goes live only through review (owner, 2026-10-05).
      if (requestedStatus !== "draft") {
        return { success: false, error: "Save your course as a draft, then submit it for review", fieldErrors: {} }
      }
    } else if (instructor.role !== "ADMIN" && !INSTRUCTOR_STATUSES.includes(requestedStatus)) {
      return { success: false, error: "Only admins can set that course status", fieldErrors: {} }
    }

    // Sellers only ever sell on the marketplace; faculty choose (default: a school program).
    const kind: CourseKind = seller ? "marketplace" : (extras.kind ?? "program")
    if (kind !== "new-economy" && !isSchoolSlug(school)) {
      return { success: false, error: null, fieldErrors: { school: "Choose a school" } }
    }
    const priceRefusal = programPriceRefusal(kind, packages)
    if (priceRefusal) return { success: false, error: null, fieldErrors: { packages: priceRefusal } }
    const product = resolveProduct({
      kind,
      extras,
      existing: null,
      actingUserId: instructor._id.toString(),
      sentProductFile: formData.has("productFile"),
    })
    if ("field" in product) return { success: false, error: null, fieldErrors: { [product.field]: product.error } }
    if (isFileFormat(product.format)) {
      if ((sentLessons ?? 0) > 0) {
        return { success: false, error: null, fieldErrors: { lessons: "A template or guide is one file — it has no lessons" } }
      }
      if (seller && extras.submitForReview && !product.productFile) {
        return { success: false, error: null, fieldErrors: { productFile: "Upload your file before submitting for review" } }
      }
      if (requestedStatus === "published" && !product.productFile) {
        return { success: false, error: null, fieldErrors: { productFile: "Upload the file before publishing" } }
      }
    }
    const pricingFields = coursePricing(kind, price, packages)
    // No course is free: nothing is saved that isn't on sale.
    if (!isOnSale(pricingFields)) return { success: false, error: null, fieldErrors: { price: PRICE_REQUIRED } }

    // Create the course
    const course = await Course.create({
      title,
      slug: generateSlug(title),
      description,
      shortDescription: shortDescription.trim() || null,
      thumbnailUrl: thumbnailUrl || null,
      instructor: instructor._id,
      level,
      status: requestedStatus,
      ...courseHome(kind, school),
      kind,
      communityUrl: extras.communityUrl,
      format: product.format,
      productFile: product.productFile,
      whatYouWillLearn,
      requirements,
      targetAudience,
      availableAt: availableAt === "invalid" ? null : availableAt,
      preEnrollEnabled,
      publishedAt: requestedStatus === "published" ? new Date() : null,
      ...pricingFields,
    })
    
    // Create lessons if provided
    if (lessonsJson) {
      try {
        const lessons = JSON.parse(lessonsJson)
        console.log("[Create Course] Parsed lessons:", lessons)
        if (Array.isArray(lessons) && lessons.length > 0) {
          const sold = soldTierKeys(pricingFields.packages ?? null)
          await Lesson.insertMany(
            lessons.map((l: { title: string; description?: string; type?: string; thumbnailUrl?: string; videoUrl?: string; content?: string; duration?: string; isFree?: boolean; minPackageKey?: string | null }, idx: number) => ({
              course: course._id,
              title: l.title,
              description: l.description || null,
              type: l.type || "video",
              videoUrl: l.videoUrl || null,
              videoThumbnailUrl: l.thumbnailUrl || null,
              content: l.content || null,
              videoDuration: l.duration ? parseInt(l.duration) : null,
              isFree: l.isFree || false,
              minPackageKey: lessonTier(l.minPackageKey, sold),
              order: idx,
              isPublished: status === "published",
            }))
          )

          // Calculate total duration in minutes
          const totalDurationSecs = lessons.reduce((sum: number, l: { duration?: string }) => sum + (l.duration ? parseInt(l.duration) : 0), 0)
          
          // Update course lesson count and duration
          await Course.findByIdAndUpdate(course._id, {
            totalLessons: lessons.length,
            totalDuration: Math.ceil(totalDurationSecs / 60),
          })
        } else {
          console.log("[Create Course] No lessons to create (empty array or not an array)")
        }
      } catch (err) {
        console.error("Failed to parse lessons JSON:", err)
        console.error("Lessons JSON value:", lessonsJson)
      }
    } else {
      console.log("[Create Course] No lessons JSON provided")
    }
    
    // Update instructor course count (faculty only — a seller has no instructor profile)
    if (!seller) {
      await User.findByIdAndUpdate(instructor._id, {
        $inc: { "instructorProfile.totalCourses": 1 },
      })
    }

    if (seller && extras.submitForReview) {
      await requestCourseReview(course._id.toString(), sellerOf(instructor))
    }

    revalidatePath("/instructor/courses")
    revalidatePath("/admin/courses")
  } catch (error) {
    console.error("Create course error:", error)
    return { success: false, error: "Failed to create course", fieldErrors: {} }
  }

  redirect(editorReturnPath(formData))
}

/** Keep the course's lesson count and duration (minutes; lessons store seconds) in step with its lessons. */
async function syncLessonTotals(courseId: string) {
  const [totals] = await Lesson.aggregate<{ count: number; seconds: number }>([
    { $match: { course: new Types.ObjectId(courseId) } },
    { $group: { _id: null, count: { $sum: 1 }, seconds: { $sum: { $ifNull: ["$videoDuration", 0] } } } },
  ])
  await Course.findByIdAndUpdate(courseId, {
    totalLessons: totals?.count ?? 0,
    totalDuration: Math.ceil((totals?.seconds ?? 0) / 60),
  })
}

// ---- Update Course ----
export async function updateCourse(
  _prevState: CourseFormState,
  formData: FormData
): Promise<CourseFormState> {
  const courseId = formData.get("courseId") as string
  const title = formData.get("title") as string
  const description = formData.get("description") as string
  const shortDescription = (formData.get("shortDescription") as string) || ""
  const thumbnailUrl = formData.get("thumbnailUrl") as string
  const level = formData.get("level") as CourseLevel
  const price = formData.get("price") as string
  const sentStatus = formData.get("status") as CourseStatus
  const school = formData.get("school") as SchoolSlug
  const lessonsJson = formData.get("lessons") as string
  const whatYouWillLearn = parseStringArray(formData.get("whatYouWillLearn"))
  const requirements = parseStringArray(formData.get("requirements"))
  const targetAudience = parseStringArray(formData.get("targetAudience"))
  const availableAt = parseAvailableAt(formData.get("availableAt"))
  const preEnrollEnabled = formData.get("preEnrollEnabled") !== "false"

  const fieldErrors: Record<string, string> = {}
  const packages = parsePackages(formData, fieldErrors)
  const extras = parseExtras(formData, fieldErrors)
  const sentLessons = lessonCount(lessonsJson)

  if (!title || title.trim().length < 3) {
    fieldErrors.title = "Title must be at least 3 characters"
  }
  if (!description || description.trim().length < 10) {
    fieldErrors.description = "Description must be at least 10 characters"
  }
  // The school is checked once the kind is known (New Economy has none).
  // Every course is paid. A program whose plans were posted is priced by them
  // (programPriceRefusal below); any other course needs its own price.
  if (!(extras.kind === "program" && packages !== null) && !(parseFloat(price) > 0)) {
    fieldErrors.price = PRICE_REQUIRED
  }
  if (availableAt === "invalid") {
    fieldErrors.availableAt = "Availability date could not be read"
  }
  if (shortDescription.length > 200) {
    fieldErrors.shortDescription = "Short description must be 200 characters or less"
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { success: false, error: null, fieldErrors }
  }

  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    // Verify ownership (admins may edit any course)
    const existingCourse = await Course.findOne({
      _id: courseId,
      ...courseScope(instructor),
    })

    if (!existingCourse) {
      return { success: false, error: "Course not found", fieldErrors: {} }
    }

    // An editor opened before someone changed the status (say "Hide from website" in the
    // admin list) sends back the status it loaded: saving it must not undo that change.
    // Only a status picked in this editor is written (audit, 2026-11-11).
    const loadedStatus = formData.get("loadedStatus")
    const status: CourseStatus =
      typeof loadedStatus === "string" && sentStatus === loadedStatus ? existingCourse.status : sentStatus

    const seller = isSellerOnly(instructor)
    if (seller) {
      // A seller never publishes (an admin does, on approval). They may keep
      // the status they have — so an approved, published course stays live
      // while they edit it — or take a live course back to draft.
      if (status !== existingCourse.status && !(status === "draft" && existingCourse.status === "published")) {
        return { success: false, error: "An admin publishes marketplace courses — submit yours for review", fieldErrors: {} }
      }
    } else if (
      instructor.role !== "ADMIN" &&
      status !== existingCourse.status &&
      // Both ends: an instructor moves a course between draft and published,
      // and never back out of a status an admin set (suspended, closed, archived).
      (!INSTRUCTOR_STATUSES.includes(status) || !INSTRUCTOR_STATUSES.includes(existingCourse.status))
    ) {
      return { success: false, error: "Only admins can set that course status", fieldErrors: {} }
    }

    const kind: CourseKind = seller ? "marketplace" : (extras.kind ?? courseKindOf(existingCourse))
    if (kind !== "new-economy" && !isSchoolSlug(school)) {
      return { success: false, error: null, fieldErrors: { school: "Choose a school" } }
    }
    const priceRefusal = programPriceRefusal(kind, packages)
    if (priceRefusal) return { success: false, error: null, fieldErrors: { packages: priceRefusal } }
    const product = resolveProduct({
      kind,
      extras,
      existing: existingCourse,
      actingUserId: instructor._id.toString(),
      sentProductFile: formData.has("productFile"),
    })
    if ("field" in product) return { success: false, error: null, fieldErrors: { [product.field]: product.error } }
    const submitting = seller && extras.submitForReview && status !== "published"
    // No way around the four checks: an admin can't publish a Marketplace
    // Creator's course from the editor unless it is approved and its checks
    // cover the content as it is now (ruling 9).
    if (
      !seller &&
      instructor.role === "ADMIN" &&
      existingCourse.instructor.toString() !== instructor._id.toString() &&
      // The stored kind counts too: a posted kind must not slip a marketplace course past the gate.
      (kind === "marketplace" || courseKindOf(existingCourse) === "marketplace") &&
      status === "published" &&
      existingCourse.status !== "published"
    ) {
      const refusal = await creatorPublishRefusal(existingCourse)
      if (refusal) return { success: false, error: refusal, fieldErrors: {} }
    }
    if (isFileFormat(product.format)) {
      if ((sentLessons ?? 0) > 0) {
        return { success: false, error: null, fieldErrors: { lessons: "A template or guide is one file — it has no lessons" } }
      }
      if (submitting && !product.productFile) {
        return { success: false, error: null, fieldErrors: { productFile: "Upload your file before submitting for review" } }
      }
      if (status === "published" && !product.productFile) {
        return { success: false, error: null, fieldErrors: { productFile: "Upload the file before publishing" } }
      }
    } else if (submitting && (sentLessons ?? existingCourse.totalLessons ?? 0) === 0) {
      return { success: false, error: null, fieldErrors: { lessons: "Add at least one lesson before submitting for review" } }
    }
    const pricingFields = coursePricing(kind, price, packages)
    // No course is free: nothing is saved that isn't on sale.
    if (!isOnSale(pricingFields)) return { success: false, error: null, fieldErrors: { price: PRICE_REQUIRED } }
    // A seller's live course: content edits go back to review (below), and the
    // price can't change at all — a course must not pass review at one price
    // and sell at another.
    const liveSellerEdit = seller && existingCourse.status === "published" && status === "published"
    if (
      liveSellerEdit &&
      (pricingFields.pricing !== existingCourse.pricing || pricingFields.price !== existingCourse.price)
    ) {
      return {
        success: false,
        error: "A live course's price can't change. Take it back to draft and submit it for review to change the price.",
        fieldErrors: {},
      }
    }
    // Nor can a live template's or guide's file: buyers download it at once,
    // so a new file must pass review before anyone can.
    if (liveSellerEdit && (product.productFile?.key ?? null) !== (existingCourse.productFile?.key ?? null)) {
      return {
        success: false,
        error: "A live template or guide's file can't change. Take it back to draft and submit it for review to change the file.",
        fieldErrors: {},
      }
    }
    // A seller taking a live course back to draft gives up its approval: it goes
    // live again only through a new review, never on the old one.
    const sellerUnpublish = seller && existingCourse.status === "published" && status === "draft"

    // Update course
    await Course.findByIdAndUpdate(courseId, {
      title,
      description,
      shortDescription: shortDescription.trim() || null,
      thumbnailUrl: thumbnailUrl || null,
      level,
      status,
      // "Archived" picked here hides it like the admin list does, remembering the status it
      // had, so "Show on website" can bring it back; any other status picked here replaces that.
      ...(status !== existingCourse.status
        ? status === "archived"
          ? { statusBeforeHidden: existingCourse.status }
          : { $unset: { statusBeforeHidden: 1 } }
        : {}),
      ...courseHome(kind, school),
      kind,
      // A form without the field (an older editor tab) leaves the link alone.
      ...(formData.has("communityUrl") ? { communityUrl: extras.communityUrl } : {}),
      format: product.format,
      productFile: product.productFile,
      whatYouWillLearn,
      // A form without the fields (an older editor tab) leaves them alone.
      ...(formData.has("requirements") ? { requirements } : {}),
      ...(formData.has("targetAudience") ? { targetAudience } : {}),
      availableAt: availableAt === "invalid" ? existingCourse.availableAt : availableAt,
      preEnrollEnabled,
      // First transition to published stamps the moment; later republishes keep it.
      ...(status === "published" && !existingCourse.publishedAt
        ? { publishedAt: new Date() }
        : {}),
      ...(sellerUnpublish
        ? {
            "review.status": "changes_requested",
            "review.note": "Taken back to draft by its creator. It needs a new review before it goes live again.",
          }
        : {}),
      ...pricingFields,
    })

    // Update lessons if provided
    if (lessonsJson) {
      try {
        const lessons = JSON.parse(lessonsJson)
        console.log("[Update Course] Parsed lessons:", lessons)
        if (Array.isArray(lessons)) {
          // Lessons keep their ids: an existing lesson (the editor sends its id
          // as tempId) is updated in place, a new one is inserted, and only the
          // ones the editor dropped are deleted. Recreating them all would orphan
          // every learner's completed lessons, resume positions, bookmarks and
          // lesson quizzes on each save.
          const existingLessons = await Lesson.find({ course: courseId }).select("_id title isPublished").lean()
          const existingIds = new Set(existingLessons.map((l) => l._id.toString()))
          // Lesson titles students could already see on a live course — anything
          // published beyond them is news (a renamed lesson counts as new).
          const announcedBefore =
            existingCourse.status === "published"
              ? new Set(existingLessons.filter((l) => l.isPublished).map((l) => l.title))
              : null
          let freshLessons: FreshLesson[] = []
          const sold = soldTierKeys(pricingFields.packages ?? existingCourse.packages)
          const rows: { id: string; fields: LessonFields }[] = lessons.map((l: { tempId?: string; title: string; description?: string; type?: string; thumbnailUrl?: string; videoUrl?: string; content?: string; duration?: string; isFree?: boolean; minPackageKey?: string | null }, idx: number) => ({
            id: l.tempId && existingIds.has(l.tempId) ? l.tempId : new Types.ObjectId().toString(),
            fields: {
              title: l.title,
              description: l.description || null,
              type: l.type || "video",
              videoUrl: l.videoUrl || null,
              videoThumbnailUrl: l.thumbnailUrl || null,
              content: l.content || null,
              videoDuration: l.duration ? parseInt(l.duration) : null,
              isFree: l.isFree || false,
              minPackageKey: lessonTier(l.minPackageKey, sold),
              order: idx,
              isPublished: status === "published",
            },
          }))
          await Lesson.deleteMany({ course: courseId, _id: { $nin: rows.map((r) => r.id) } })

          if (rows.length > 0) {
            await Lesson.bulkWrite(
              rows.map((r) =>
                existingIds.has(r.id)
                  ? { updateOne: { filter: { _id: r.id, course: courseId }, update: { $set: r.fields } } }
                  : { insertOne: { document: { _id: r.id, course: courseId, ...r.fields } } }
              )
            )
            if (announcedBefore && status === "published") {
              freshLessons = rows
                .filter((r) => !announcedBefore.has(r.fields.title))
                .map((r) => ({ _id: r.id, ...r.fields }))
            }
          }

          // Calculate total duration in minutes
          const totalDurationSecs = lessons.reduce((sum: number, l: { duration?: string }) => sum + (l.duration ? parseInt(l.duration) : 0), 0)
          
          // Update course lesson count and duration
          await Course.findByIdAndUpdate(courseId, {
            totalLessons: lessons.length,
            totalDuration: Math.ceil(totalDurationSecs / 60),
          })

          if (freshLessons.length > 0) {
            void announceLessons(courseId, title, pricingFields.packages ?? existingCourse.packages, freshLessons)
          }
        } else {
          console.log("[Update Course] Lessons is not an array")
        }
      } catch (err) {
        console.error("Failed to parse lessons JSON:", err)
        console.error("Lessons JSON value:", lessonsJson)
      }
    } else {
      console.log("[Update Course] No lessons JSON provided")
    }

    if (submitting) {
      await requestCourseReview(courseId, sellerOf(instructor))
    } else if (liveSellerEdit) {
      await requestLiveCourseReview(courseId, sellerOf(instructor))
    }

    revalidatePath("/instructor/courses")
    revalidatePath(`/instructor/courses/${courseId}/edit`)
    revalidatePath("/admin/courses")
  } catch (error) {
    console.error("Update course error:", error)
    return { success: false, error: "Failed to update course", fieldErrors: {} }
  }

  redirect(editorReturnPath(formData))
}

type LessonFields = {
  title: string
  description: string | null
  type: string
  videoUrl: string | null
  videoThumbnailUrl: string | null
  content: string | null
  videoDuration: number | null
  isFree: boolean
  minPackageKey: PackageKey | null
  order: number
  isPublished: boolean
}

type FreshLesson = { _id: { toString(): string }; title: string } & Parameters<typeof canAccessLesson>[1]

/**
 * Tell the students who can open them that lessons were just published on a
 * live course. Students are grouped by exactly which new lessons their package
 * opens, so nobody is told about a lesson that is locked for them.
 */
async function announceLessons(
  courseId: string,
  courseTitle: string,
  packages: Parameters<typeof canAccessLesson>[0]["packages"],
  fresh: FreshLesson[]
) {
  try {
    const enrollments = await Enrollment.find({ course: courseId, status: { $in: ["active", "completed"] } })
      .select("user packageKey")
      .lean()
    const groups = new Map<string, { lessons: FreshLesson[]; users: string[] }>()
    for (const enrollment of enrollments) {
      const open = fresh.filter((lesson) => canAccessLesson({ packages }, lesson, enrollment))
      if (open.length === 0) continue
      const key = open.map((lesson) => lesson._id.toString()).join(",")
      const group = groups.get(key) ?? { lessons: open, users: [] }
      group.users.push(enrollment.user.toString())
      groups.set(key, group)
    }
    await Promise.all(
      [...groups.values()].map(({ lessons, users }) => {
        const one = lessons.length === 1
        return notifyUsers(users, {
          type: "course",
          title: (one ? `New lesson: ${lessons[0].title}` : `${lessons.length} new lessons in ${courseTitle}`).slice(0, 120),
          body: (one
            ? `Now available in ${courseTitle}.`
            : lessons.slice(0, 3).map((lesson) => lesson.title).join(" · ") + (lessons.length > 3 ? " · …" : "")
          ).slice(0, 500),
          href: one ? `/dashboard/courses/${courseId}/learn/${lessons[0]._id.toString()}` : `/dashboard/courses/${courseId}`,
          courseId,
        })
      })
    )
  } catch (error) {
    console.error("Announce lessons error:", error)
  }
}

// ---- Delete Course ----
/** What the delete dialog shows when a delete is refused; success redirects instead. */
export type DeleteCourseState = { error: string } | null

export async function deleteCourse(_prev: DeleteCourseState, formData: FormData): Promise<DeleteCourseState> {
  const courseId = formData.get("courseId")

  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    const course =
      typeof courseId === "string" && /^[a-f0-9]{24}$/.test(courseId)
        ? // Lean: the raw document is what deleteCourseAndContent puts back if an order slips in.
          await Course.findOne({
            _id: courseId,
            ...courseScope(instructor),
          }).lean()
        : null

    if (!course) {
      // Just redirect without error for form action
      redirect(editorReturnPath(formData))
    }

    // Never a course still on the website, nor one anyone has enrolled in or paid for (lib/course-deletion.ts).
    if (isLiveOnWebsite(course.status)) {
      return {
        error:
          instructor.role === "ADMIN"
            ? "It's live on the website. Hide it from the website on the admin Courses page first, then delete it."
            : "It's live on the website. Move it to draft first, then delete it.",
      }
    }
    const refusal = await courseDeletionRefusal(course._id)
    if (refusal) {
      return {
        error:
          instructor.role === "ADMIN"
            ? `${refusal} Hide it from the website on the admin Courses page instead.`
            : `${refusal} Move it to draft instead, or ask an admin to hide it from the website.`,
      }
    }

    // The same delete as the admin's (lib/course-deletion.ts): every piece of the course's own
    // content goes, and the owner's course count drops (no longer the acting user's).
    // Media is collected first and removed only once the course is really gone.
    const lessonVideos = (await Lesson.find({ course: course._id }).select("videoPublicId").lean())
      .map((lesson) => lesson.videoPublicId)
      .filter((publicId): publicId is string => Boolean(publicId))
    const lateRefusal = await deleteCourseAndContent(course)
    if (lateRefusal) return { error: `${lateRefusal} Move it to draft instead, or ask an admin to hide it from the website.` }

    if (course.thumbnailPublicId) {
      await deleteFromCloudinary(course.thumbnailPublicId, "image")
    }
    for (const publicId of lessonVideos) {
      await deleteFromCloudinary(publicId, "video")
    }

    revalidatePath("/instructor/courses")
    revalidatePath("/admin/courses")
  } catch (error) {
    console.error("Delete course error:", error)
  }

  redirect(editorReturnPath(formData))
}

// ---- Lessons (TEACH scope) ----
/**
 * The course whose lessons this user may change, or null: a course they may
 * edit (`courseScope` — the owner, a seller's own, or any for an admin), or a
 * program they are assigned to teach (lib/teaching.ts). Lessons are the
 * tutor's job (team call, 2026-11-04: "it is the instructor's job to place
 * the lessons"; owner: "the tutor should be able to add the lessons and how
 * many hours per video if recorded"). Everything else about a course — its
 * title, copy, plans, prices, publishing and exam — stays with courseScope.
 */
async function lessonCourse(instructor: { _id: { toString(): string }; role?: string }, courseId: string) {
  if (typeof courseId !== "string" || !/^[a-f0-9]{24}$/i.test(courseId)) return null
  const fields = "_id status packages instructor"
  const own = await Course.findOne({ _id: courseId, ...courseScope(instructor) }).select(fields).lean()
  if (own) return own
  return teachesCourse({ id: instructor._id.toString(), role: instructor.role ?? "USER" }, courseId, fields)
}

/** Whether this user may edit the course itself (its copy, plans and exam) — not only its lessons. */
async function editsCourse(instructor: { _id: unknown; role?: string }, courseId: string): Promise<boolean> {
  return Boolean(await Course.exists({ _id: courseId, ...courseScope(instructor) }))
}

const LESSON_TEXT_LIMIT = 200_000

/**
 * The lesson form (add and edit). A recorded video's length is typed as hours
 * and minutes and stored in seconds (`videoDuration`); 0h 0m = not stated,
 * so the program page leaves it out of its video total rather than guess.
 */
const LessonFormSchema = z
  .object({
    title: z.string().trim().min(2, "Title is required").max(150, "Title must be 150 characters or less"),
    description: z.string().trim().max(2000, "Description must be 2,000 characters or less"),
    type: z.enum(["video", "text"], { error: "Choose a lesson type" }),
    videoUrl: z.string().trim().max(2000, "That link is too long"),
    content: z.string().max(LESSON_TEXT_LIMIT, "The lesson text is too long"),
    lengthHours: z.coerce.number({ error: "Hours must be a number" }).int("Whole hours only").min(0, "Hours can't be negative").max(24, "A video can't be longer than 24 hours"),
    lengthMinutes: z.coerce.number({ error: "Minutes must be a number" }).int("Whole minutes only").min(0, "Minutes can't be negative").max(59, "Minutes go up to 59"),
    isFree: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.type !== "video") return
    const problem = v.videoUrl ? lessonVideoUrlError(v.videoUrl) : "Upload the video or paste its link"
    if (problem) ctx.addIssue({ code: "custom", path: ["videoUrl"], message: problem })
  })

type LessonForm = z.infer<typeof LessonFormSchema>

function parseLessonForm(formData: FormData): { data: LessonForm; fieldErrors: null } | { data: null; fieldErrors: Record<string, string> } {
  const text = (name: string) => {
    const value = formData.get(name)
    return typeof value === "string" ? value : ""
  }
  const parsed = LessonFormSchema.safeParse({
    title: text("title"),
    description: text("description"),
    type: text("type") || "video",
    videoUrl: text("videoUrl"),
    content: text("content"),
    lengthHours: text("lengthHours") || "0",
    lengthMinutes: text("lengthMinutes") || "0",
    isFree: formData.get("isFree") === "true",
  })
  if (parsed.success) return { data: parsed.data, fieldErrors: null }
  const fieldErrors: Record<string, string> = {}
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0] ?? "form")
    fieldErrors[key] ??= issue.message
  }
  return { data: null, fieldErrors }
}

/**
 * The stored fields a lesson form sets. The length is the video's, or a text
 * lesson's reading time (the course editor's "Reading time" — the same field),
 * so a text lesson keeps it.
 */
function lessonFields(form: LessonForm) {
  const video = form.type === "video"
  const seconds = form.lengthHours * 3600 + form.lengthMinutes * 60
  return {
    title: form.title,
    description: form.description || null,
    type: form.type,
    videoUrl: video ? form.videoUrl : null,
    content: video ? null : form.content.trim() || null,
    videoDuration: seconds > 0 ? seconds : null,
    isFree: form.isFree,
  }
}

function revalidateLessons(courseId: string) {
  revalidatePath(`/instructor/courses/${courseId}/lessons`)
  revalidatePath(`/instructor/courses/${courseId}`)
}

/**
 * A lesson change on a seller's own LIVE marketplace course sends it back to
 * review, as an edit in the course editor does (`updateCourse`). A no-op for
 * programs, drafts, admins and teaching faculty (`requestLiveCourseReview`
 * matches only the seller's own published marketplace course).
 */
async function reviewLiveLessonEdit(courseId: string, instructor: Parameters<typeof sellerOf>[0]): Promise<void> {
  await requestLiveCourseReview(courseId, sellerOf(instructor)).catch((err) =>
    console.error("[Lessons] couldn't send the live course back to review:", err)
  )
}

// ---- Add Lesson ----
export async function addLesson(
  _prevState: CourseFormState,
  formData: FormData
): Promise<CourseFormState> {
  const courseId = formData.get("courseId") as string
  const form = parseLessonForm(formData)
  if (!form.data) return { success: false, error: null, fieldErrors: form.fieldErrors }

  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    const course = await lessonCourse(instructor, courseId)
    if (!course) {
      return { success: false, error: "Course not found", fieldErrors: {} }
    }

    // Get next order
    const lastLesson = await Lesson.findOne({ course: courseId })
      .sort({ order: -1 })
      .select("order")
    const order = lastLesson ? lastLesson.order + 1 : 0

    await Lesson.create({
      course: courseId,
      ...lessonFields(form.data),
      minPackageKey: lessonTier(formData.get("minPackageKey"), soldTierKeys(course.packages)),
      order,
      isPublished: course.status === "published",
    })

    await syncLessonTotals(courseId)
    await reviewLiveLessonEdit(courseId, instructor)

    revalidateLessons(courseId)
    return { success: true, error: null, fieldErrors: {} }
  } catch (error) {
    console.error("Add lesson error:", error)
    return { success: false, error: "Failed to add lesson", fieldErrors: {} }
  }
}

// ---- Edit Lesson ----
/**
 * Saves one lesson from the lesson manager's edit dialog: its title,
 * description, type, video (upload or link) and length, text, plan and free
 * preview. Its place in the course and its published state are left alone.
 */
export async function updateLesson(
  _prevState: CourseFormState,
  formData: FormData
): Promise<CourseFormState> {
  const courseId = formData.get("courseId") as string
  const lessonId = formData.get("lessonId") as string
  const form = parseLessonForm(formData)
  if (!form.data) return { success: false, error: null, fieldErrors: form.fieldErrors }
  if (typeof lessonId !== "string" || !/^[a-f0-9]{24}$/i.test(lessonId)) {
    return { success: false, error: "Lesson not found", fieldErrors: {} }
  }

  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    const course = await lessonCourse(instructor, courseId)
    if (!course) return { success: false, error: "Course not found", fieldErrors: {} }

    const lesson = await Lesson.findOneAndUpdate(
      { _id: lessonId, course: courseId },
      {
        $set: {
          ...lessonFields(form.data),
          minPackageKey: lessonTier(formData.get("minPackageKey"), soldTierKeys(course.packages)),
        },
      },
      { new: true }
    ).select("_id")
    if (!lesson) return { success: false, error: "Lesson not found", fieldErrors: {} }

    await syncLessonTotals(courseId)
    await reviewLiveLessonEdit(courseId, instructor)

    revalidateLessons(courseId)
    return { success: true, error: null, fieldErrors: {} }
  } catch (error) {
    console.error("Update lesson error:", error)
    return { success: false, error: "Failed to save the lesson", fieldErrors: {} }
  }
}

/** A lesson as the lesson manager shows and edits it. */
export type ManagedLesson = {
  id: string
  title: string
  description: string | null
  type: "video" | "live" | "text"
  videoUrl: string | null
  content: string | null
  /** Seconds; null when not stated. */
  duration: number | null
  order: number
  isFree: boolean
  minPackageKey: PackageKey | null
}

/**
 * The lessons page's data: a course whose lessons the caller may change
 * (`lessonCourse` — so an assigned tutor too), its lessons, the tiers a
 * lesson may require, and whether the caller may also edit the course itself
 * (owner and admins), which shows "Edit Course" and the lesson quizzes.
 */
export async function fetchCourseLessons(courseId: string): Promise<{
  course: { id: string; title: string; status: CourseStatus; tiers: PackageKey[] }
  lessons: ManagedLesson[]
  canEditCourse: boolean
} | null> {
  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()
    const scoped = await lessonCourse(instructor, courseId)
    if (!scoped) return null

    const [course, lessons, canEditCourse] = await Promise.all([
      Course.findById(courseId).select("title status packages").lean(),
      Lesson.find({ course: courseId }).sort({ order: 1 }).lean(),
      editsCourse(instructor, courseId),
    ])
    if (!course) return null

    const sold = soldTierKeys(course.packages)
    return {
      course: {
        id: course._id.toString(),
        title: course.title,
        status: course.status as CourseStatus,
        tiers: (["basic", "standard", "executive"] as const).filter((k) => sold.has(k)),
      },
      lessons: lessons.map((l, idx) => ({
        id: l._id.toString(),
        title: l.title,
        description: l.description ?? null,
        type: l.type,
        videoUrl: l.videoUrl ?? null,
        content: l.content ?? null,
        duration: l.videoDuration ?? null,
        order: idx,
        isFree: Boolean(l.isFree),
        minPackageKey: l.minPackageKey ?? null,
      })),
      canEditCourse,
    }
  } catch (error) {
    console.error("Fetch course lessons error:", error)
    return null
  }
}

// ---- Lesson minimum package ----
/**
 * Sets the lowest tier that can open a lesson (null = everyone). Called from
 * the lesson manager's per-row select; scoped like the other
 * lesson mutations (lessonCourse: the owner, an admin or an assigned tutor).
 */
export async function setLessonMinPackage(
  courseId: string,
  lessonId: string,
  minPackageKey: string | null
): Promise<{ success: boolean; error: string | null }> {
  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    const course = await lessonCourse(instructor, courseId)
    if (!course) return { success: false, error: "Course not found" }
    // A browser-sent id: an object would reach the query below as an operator.
    if (typeof lessonId !== "string" || !/^[a-f0-9]{24}$/.test(lessonId)) return { success: false, error: "Lesson not found" }

    // Only a tier the course sells may gate a lesson; null opens it to every enrolment.
    if (minPackageKey !== null && !(isPackageKey(minPackageKey) && soldTierKeys(course.packages).has(minPackageKey))) {
      return { success: false, error: "This course doesn't sell that plan" }
    }

    const lesson = await Lesson.findOneAndUpdate(
      { _id: lessonId, course: courseId },
      { minPackageKey },
      { new: true }
    ).select("_id")
    if (!lesson) return { success: false, error: "Lesson not found" }
    await reviewLiveLessonEdit(courseId, instructor)

    revalidateLessons(courseId)
    return { success: true, error: null }
  } catch (error) {
    console.error("Set lesson package error:", error)
    return { success: false, error: "Failed to update lesson" }
  }
}

// ---- Move Lesson (2026-11-12) ----
/**
 * Moves a lesson one place up or down: the lessons page's arrows (its grip icon
 * never dragged, so lessons couldn't be reordered at all). Same scope as the
 * other lesson edits (lessonCourse: the owner, an admin or the program's
 * assigned tutor). The course's orders are rewritten 0…n-1, so duplicate or
 * gapped orders settle on the first move.
 */
export async function moveLesson(
  courseId: string,
  lessonId: string,
  direction: "up" | "down"
): Promise<{ success: boolean; error: string | null }> {
  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()

    const course = await lessonCourse(instructor, courseId)
    if (!course) return { success: false, error: "Course not found" }
    // A browser-sent id: an object would reach the query below as an operator.
    if (typeof lessonId !== "string" || !/^[a-f0-9]{24}$/.test(lessonId)) return { success: false, error: "Lesson not found" }
    if (direction !== "up" && direction !== "down") return { success: false, error: "Choose up or down" }

    // The lessons page lists by `order`; ties keep insertion order, hence _id second.
    const lessons = await Lesson.find({ course: courseId }).sort({ order: 1, _id: 1 }).select("_id").lean()
    const ids = lessons.map((l) => l._id)
    const from = ids.findIndex((id) => id.toString() === lessonId)
    if (from === -1) return { success: false, error: "Lesson not found" }
    const to = direction === "up" ? from - 1 : from + 1
    // Already first or last: nothing to move.
    if (to < 0 || to >= ids.length) return { success: true, error: null }
    ;[ids[from], ids[to]] = [ids[to], ids[from]]

    await Lesson.bulkWrite(
      ids.map((id, order) => ({ updateOne: { filter: { _id: id, course: course._id }, update: { $set: { order } } } }))
    )
    await reviewLiveLessonEdit(courseId, instructor)

    revalidateLessons(courseId)
    return { success: true, error: null }
  } catch (error) {
    console.error("Move lesson error:", error)
    return { success: false, error: "Couldn't move the lesson. Try again." }
  }
}

// ---- Delete Lesson ----
export async function deleteLesson(formData: FormData): Promise<void> {
  const courseId = formData.get("courseId") as string
  const lessonId = formData.get("lessonId") as string

  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()
    
    // The owner, an admin or the program's assigned tutor (lessonCourse).
    const course = await lessonCourse(instructor, courseId)
    if (!course) {
      return // Just return without doing anything
    }
    
    // Browser-sent ids: checked before they reach a query.
    if (typeof lessonId !== "string" || !/^[a-f0-9]{24}$/.test(lessonId)) return

    const lesson = await Lesson.findOne({
      _id: lessonId,
      course: courseId,
    })

    if (lesson) {
      // The lesson goes first: a failed delete must not leave a lesson whose video is already gone.
      const videoPublicId = lesson.videoPublicId
      await lesson.deleteOne()
      if (videoPublicId) {
        await deleteFromCloudinary(videoPublicId, "video")
      }

      // Update course lesson count
      await syncLessonTotals(courseId)
      await reviewLiveLessonEdit(courseId, instructor)
    }

    revalidateLessons(courseId)
  } catch (error) {
    console.error("Delete lesson error:", error)
  }
}

// ---- Upload Course Thumbnail ----
export async function uploadCourseThumbnail(
  courseId: string,
  file: string // Base64 or URL
) {
  try {
    await connectDB()
    const instructor = await getAuthenticatedInstructor()
    
    const course = await Course.findOne({
      _id: courseId,
      ...courseScope(instructor),
    })
    
    if (!course) {
      return { success: false, error: "Course not found" }
    }
    
    // Delete old thumbnail if exists
    if (course.thumbnailPublicId) {
      await deleteFromCloudinary(course.thumbnailPublicId, "image")
    }
    
    // Upload new thumbnail
    const result = await uploadThumbnail(file)
    
    // Update course
    course.thumbnailUrl = result.url
    course.thumbnailPublicId = result.publicId
    await course.save()
    
    revalidatePath("/instructor/courses")
    revalidatePath(`/instructor/courses/${courseId}/edit`)
    
    return { success: true, url: result.url }
  } catch (error) {
    console.error("Upload thumbnail error:", error)
    return { success: false, error: "Failed to upload thumbnail" }
  }
}
