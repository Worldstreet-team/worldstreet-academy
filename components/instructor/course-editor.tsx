"use client"
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, CopyIcon, EyeIcon, FileIcon, PlusIcon, SendIcon, SquarePenIcon, Trash2Icon, VideoIcon } from "@/components/icons"

import { useActionState, useState, type Dispatch, type SetStateAction } from "react"
import Link from "next/link"
import Image from "next/image"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { MediaUpload } from "@/components/ui/media-upload"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@/components/ui/collapsible"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { SectionDivider } from "@/components/instructor/section-divider"
import { CHECK_STATUS_LABEL, REVIEW_CHECK_DETAILS, type ReviewCheckKey, type ReviewCheckStatus } from "@/lib/review-checks"
import { cn } from "@/lib/utils"
import { COHORT_TIME_ZONE } from "@/lib/cohort"
import { EmptyState } from "@/components/shared/empty-state"
import { ArtCourses } from "@/components/shared/illustrations"
import { RichTextEditor } from "@/components/ui/rich-text-editor"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import { useUser } from "@/components/providers/user-provider"
import { courseCredit } from "@/lib/faculty"
import type { Lesson, CourseLevel, CoursePricing, CourseStatus } from "@/lib/types"

import { RenderIcon } from "@/components/shared/render-icon"
import { SCHOOLS, type SchoolSlug } from "@/lib/schools"
import type { CourseKind, CourseReviewStatus, ICoursePackage, PackageKey } from "@/lib/db/models"
import { COURSE_KIND_LABEL } from "@/lib/course-kind"
import {
  COURSE_FORMATS,
  FORMAT_BLURB,
  FORMAT_LABEL,
  isFileFormat,
  type CourseFormat,
  type ProductFileValue,
} from "@/lib/course-format"
import { ProductFileField } from "@/components/instructor/product-file-field"
import { PACKAGE_KEYS, PACKAGE_LABEL, PROGRAM_PRICE_LIST_LINE } from "@/lib/entitlements"
import { isoToLocalInput, localInputToIso } from "@/lib/datetime-local"
import {
  PackageEditor,
  ladderPrice,
  toCoursePackage,
  toEditorPackage,
  type EditorPackage,
} from "@/components/instructor/package-editor"

// Minimal course data for editing
type EditableCourse = {
  id: string
  title: string
  description: string
  shortDescription?: string
  thumbnailUrl: string | null
  level: CourseLevel
  pricing: CoursePricing
  price: number | null
  status: CourseStatus
  school: SchoolSlug | null
  whatYouWillLearn?: string[]
  requirements?: string[]
  targetAudience?: string[]
  availableAt?: string | null
  preEnrollEnabled?: boolean
  packages?: ICoursePackage[]
  /** Missing = a school program (legacy rows). */
  kind?: CourseKind
  communityUrl?: string | null
  /** Marketplace only; null reads "course". */
  format?: CourseFormat | null
  /** Templates and guides: the one downloadable file. */
  productFile?: ProductFileValue | null
  /** Published: the course can't switch between lessons and a file. */
  formatLocked?: boolean
  /** The marketplace quality review (sellers' courses). */
  review?: {
    status: CourseReviewStatus
    submittedAt: string | null
    reviewedAt: string | null
    note: string | null
    /** The four recorded quality checks, in pipeline order. */
    checks?: { key: ReviewCheckKey; status: ReviewCheckStatus | null; note: string | null }[]
  }
  /** The seller's own link to this live marketplace course. */
  share?: { url: string; note: string } | null
  /** The course's owner, whom the student preview credits (null: the account is gone). */
  owner?: { role: string | null; firstName: string; lastName: string; avatarUrl: string | null } | null
}

const KIND_ITEMS = (["program", "marketplace", "new-economy"] as const).map((value) => ({
  value,
  label: COURSE_KIND_LABEL[value],
}))

const LEVEL_ITEMS = [
  { value: "beginner", label: "Beginner" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
]

const SCHOOL_ITEMS = SCHOOLS.map((s) => ({ value: s.slug, label: s.name }))

function formatDay(iso: string): string {
  // 2026-11-12: one fixed zone, so the server's render (UTC) and the browser's agree —
  // a review stamped between midnight and 1 am Lagos printed two different days.
  // return new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium" })
  return new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: COHORT_TIME_ZONE })
}

/** An editable list of short lines: what students learn, requirements, who it is for. */
function LineListField({
  label,
  helper,
  item,
  items,
  setItems,
}: {
  label: string
  helper?: string
  /** One line's name, e.g. "Objective": the placeholder, remove label and add button use it. */
  item: string
  items: string[]
  setItems: Dispatch<SetStateAction<string[]>>
}) {
  const noun = item.toLowerCase()
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {helper && <p className="text-[10px] text-muted-foreground">{helper}</p>}
      <div className="space-y-2">
        {items.map((value, i) => (
          <div className="flex items-center gap-2" key={i}>
            <Input
              value={value}
              placeholder={`${item} ${i + 1}`}
              onChange={(e) => setItems((prev) => prev.map((o, j) => (j === i ? e.target.value : o)))}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${noun}`}
              onClick={() => setItems((prev) => prev.filter((_, j) => j !== i))}
            >
              <Trash2Icon size={14} />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => setItems((prev) => [...prev, ""])}>
          <PlusIcon size={14} />
          Add {noun}
        </Button>
      </div>
    </div>
  )
}

/** "Your link" with a copy button — sales through it pay the seller the larger share. */
function ShareLink({ url, note }: { url: string; note: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-1.5 rounded-md border p-3">
      <Label htmlFor="ed-share">Your link</Label>
      <div className="flex gap-2">
        <Input id="ed-share" value={url} readOnly onFocus={(e) => e.currentTarget.select()} className="text-12" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1600)
            })
          }}
        >
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-[10px] text-muted-foreground">{note}</p>
    </div>
  )
}

/** Where a seller's marketplace course stands in review, and what the reviewer said. */
/** The four quality checks and where each stands (shown once a course is in or back from review). */
function ReviewChecks({ checks }: { checks: NonNullable<NonNullable<EditableCourse["review"]>["checks"]> }) {
  return (
    <div className="space-y-1 pt-1">
      <p className="text-[11px] font-semibold text-foreground">Quality control</p>
      <ul className="space-y-0.5 text-[11px] text-muted-foreground">
        {checks.map((c) => (
          <li key={c.key}>
            {REVIEW_CHECK_DETAILS[c.key].title} · {CHECK_STATUS_LABEL[c.status ?? "none"]}
          </li>
        ))}
      </ul>
    </div>
  )
}

function ReviewState({
  review,
  status,
  seller,
}: {
  review: NonNullable<EditableCourse["review"]>
  status: CourseStatus
  seller: boolean
}) {
  if (review.status === "pending") {
    return (
      <div className="rounded-md border p-3 text-[11px] text-muted-foreground">
        <p>
          <span className="font-semibold text-foreground">In review</span>
          {review.submittedAt ? ` since ${formatDay(review.submittedAt)}` : ""}. An admin checks it against the quality
          standards — {seller ? "we'll email you the decision." : "approve or request changes from Courses → Review queue."}
        </p>
        {review.checks && <ReviewChecks checks={review.checks} />}
      </div>
    )
  }
  if (review.status === "changes_requested") {
    return (
      <div className="space-y-1 rounded-md border border-warning-border p-3 text-[11px]">
        <p className="font-semibold text-foreground">Changes requested</p>
        {review.note && <p className="whitespace-pre-line text-muted-foreground">{review.note}</p>}
        {seller && <p className="text-muted-foreground">Make the changes, then choose Save &amp; submit for review.</p>}
        {review.checks && <ReviewChecks checks={review.checks} />}
      </div>
    )
  }
  if (review.status === "approved") {
    return (
      <p className="rounded-md border p-3 text-[11px] text-muted-foreground">
        <span className="font-semibold text-foreground">Approved</span>
        {review.reviewedAt ? ` ${formatDay(review.reviewedAt)}` : ""}
        {status === "published" ? " · live on the marketplace. Your edits go live as you save." : "."}
      </p>
    )
  }
  return seller ? (
    <p className="rounded-md border p-3 text-[11px] text-muted-foreground">
      When it&apos;s ready, choose <span className="font-semibold text-foreground">Save &amp; submit for review</span>. An
      admin checks every marketplace course before it goes live.
    </p>
  ) : null
}

/* ─── Duration helpers (stored in seconds) ─── */

/** Format seconds as HH:MM:SS for the editor duration field */
function formatDurationTimecode(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return "00:00"
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`
  return `${pad(m)}:${pad(s)}`
}

/**
 * Whole hours and the minutes left over, from seconds, rounded to the minute
 * first (as the lesson manager's `splitLength`), so 3,580 s reads 1 h 0 m —
 * never "0 h 60 m", which the 59-minute cap would then cut short.
 */
function partsFromLength(seconds: number): { hours: string; minutes: string } {
  if (!seconds || seconds <= 0) return { hours: "", minutes: "" }
  const totalMinutes = Math.max(1, Math.round(seconds / 60))
  return { hours: String(Math.floor(totalMinutes / 60)), minutes: String(totalMinutes % 60) }
}

/** Seconds, as the editor stores them, from typed hours and minutes; "" when both are empty or zero. */
function lengthFromParts(hours: string, minutes: string): string {
  const h = Math.min(24, Math.max(0, parseInt(hours) || 0))
  const m = Math.min(59, Math.max(0, parseInt(minutes) || 0))
  const seconds = h * 3600 + m * 60
  return seconds > 0 ? String(seconds) : ""
}

/** Human-readable summary: "23s", "3m", "1hr 10min", "4hrs 10min" */
function formatDurationHuman(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return "0s"
  const h = Math.floor(totalSeconds / 3600)
  const m = Math.floor((totalSeconds % 3600) / 60)
  const s = totalSeconds % 60
  if (h === 0 && m === 0) return `${s}s`
  if (h === 0) return s > 0 ? `${m}m ${s}s` : `${m}m`
  if (m === 0) return h === 1 ? "1hr" : `${h}hrs`
  return h === 1 ? `1hr ${m}min` : `${h}hrs ${m}min`
}
import {
  createCourse,
  updateCourse,
  type CourseFormState,
} from "@/lib/actions/instructor"
import { getImageUploadUrl, getVideoUploadUrl } from "@/lib/actions/upload"

/* ─── Local Lesson Type (client-side, not yet persisted) ─── */
type EditorLesson = {
  tempId: string
  title: string
  description: string
  type: "video" | "text"
  thumbnailUrl: string
  videoUrl: string
  content: string
  duration: string
  autoDuration: boolean
  isFree: boolean
  minPackageKey: PackageKey | ""
}

const typeIcons = {
  video: VideoIcon,
  text: FileIcon,
}

const initialFormState: CourseFormState = {
  success: false,
  error: null,
  fieldErrors: {},
}

function emptyLesson(): EditorLesson {
  return {
    tempId: crypto.randomUUID(),
    title: "",
    description: "",
    type: "video",
    thumbnailUrl: "",
    videoUrl: "",
    content: "",
    duration: "",
    autoDuration: true,
    isFree: false,
    minPackageKey: "",
  }
}

/* ─── Main Course Editor ─── */
export function CourseEditor({
  course,
  existingLessons = [],
  adminMode = false,
  returnTo = "/instructor/courses",
  splitNote,
}: {
  course?: EditableCourse
  existingLessons?: Lesson[]
  /** Admin portal context: full status set, admin back-link. */
  adminMode?: boolean
  returnTo?: string
  /** The marketplace split, shown under a marketplace course's price (lib/marketplace.ts sellerSplitNote). */
  splitNote?: string
}) {
  const user = useUser()
  // Only approved marketplace sellers reach the editor without a faculty role
  // (the instructor layout's gate). The server enforces their rules again.
  const sellerMode = user.role === "USER"
  const isEdit = !!course
  const action = isEdit ? updateCourse : createCourse
  const [status, setStatus] = useState(course?.status ?? "draft")
  const [state, formAction, isPending] = useActionState(
    async (prev: CourseFormState, formData: FormData) => {
      const result = await action(prev, formData)
      // A save that went through redirects; one that comes back was refused,
      // so the course keeps its saved status — the badge mustn't claim
      // "Published" for a course that is still a draft.
      if (!result.success) setStatus(course?.status ?? "draft")
      return result
    },
    initialFormState
  )

  /* Course fields */
  const [title, setTitle] = useState(course?.title ?? "")
  const [description, setDescription] = useState(course?.description ?? "")
  const [shortDescription, setShortDescription] = useState(course?.shortDescription ?? "")
  const [thumbnailUrl, setThumbnailUrl] = useState(course?.thumbnailUrl ?? "")
  const [level, setLevel] = useState(course?.level ?? "beginner")
  const [school, setSchool] = useState<SchoolSlug | "">(course?.school ?? "")
  // Every course is paid (owner, 2026-11-03): there is no "free" to choose, and an unpriced draft starts empty.
  const [price, setPrice] = useState(course?.price ? course.price.toString() : "")
  const [objectives, setObjectives] = useState<string[]>(course?.whatYouWillLearn ?? [])
  const [requirements, setRequirements] = useState<string[]>(course?.requirements ?? [])
  const [audience, setAudience] = useState<string[]>(course?.targetAudience ?? [])
  const [availableAtLocal, setAvailableAtLocal] = useState(isoToLocalInput(course?.availableAt))
  const [preEnrollEnabled, setPreEnrollEnabled] = useState(course?.preEnrollEnabled ?? true)
  const [packages, setPackages] = useState<EditorPackage[]>(
    (course?.packages ?? []).map(toEditorPackage)
  )
  const [kind, setKind] = useState<CourseKind>(course?.kind ?? (sellerMode ? "marketplace" : "program"))
  // The student preview's credit: an existing course's owner (sent by the server), else the
  // person creating it. Follows the kind picker, like learners' cards.
  const previewCredit = courseCredit(kind, course ? (course.owner ?? null) : user)
  const [communityUrl, setCommunityUrl] = useState(course?.communityUrl ?? "")
  const [format, setFormat] = useState<CourseFormat>(course?.format ?? "course")
  const [productFile, setProductFile] = useState<ProductFileValue | null>(course?.productFile ?? null)
  const fileFormat = kind === "marketplace" && isFileFormat(format)
  // A published course keeps its family: lessons stay lessons, a file stays a file.
  const formatItems = COURSE_FORMATS.filter(
    (value) => !course?.formatLocked || isFileFormat(value) === isFileFormat(course.format ?? "course")
  ).map((value) => ({ value, label: FORMAT_LABEL[value] }))
  const statusItems = [
    { value: "draft", label: "Draft" },
    { value: "published", label: "Published" },
    ...(adminMode
      ? [
          { value: "suspended", label: "Suspended" },
          { value: "closed", label: "Closed" },
        ]
      : []),
    { value: "archived", label: "Hidden" },
  ]
  const [submitForReview, setSubmitForReview] = useState(false)
  const review = course?.review ?? { status: "none" as const, submittedAt: null, reviewedAt: null, note: null }
  // Marketplace and New Economy courses sell at one price (owner, 2026-10-05):
  // only a school program has a package ladder.
  const ladderActive = kind === "program"
  // With a ladder, the course's scalar pricing is the cheapest enabled
  // tier (the server derives the same in updateCourse/createCourse); the
  // hidden fields mirror that so the server's price check keeps passing.
  const derivedPrice = ladderActive ? ladderPrice(packages) : null
  const effectivePrice = derivedPrice === null ? price : String(derivedPrice)
  const [previewError, setPreviewError] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)

  /* Reset the broken-preview flag whenever a new thumbnail URL comes in —
     done at the change site rather than in an effect (react-hooks lint). */
  function changeThumbnailUrl(url: string) {
    setThumbnailUrl(url)
    setPreviewError(false)
  }

  /* Get presigned URL for course thumbnail upload */
  async function getCourseThumbnailPresignedUrl(file: File) {
    setUploadError(null)
    const result = await getImageUploadUrl(file.name, file.type)
    if (!result.success) {
      setUploadError(result.error || "Failed to prepare upload")
    }
    return result
  }

  /* Get presigned URL for lesson thumbnail upload */
  async function getLessonThumbnailPresignedUrl(file: File) {
    return await getImageUploadUrl(file.name, file.type)
  }

  /* Get presigned URL for lesson video upload */
  async function getLessonVideoPresignedUrl(file: File) {
    return await getVideoUploadUrl(file.name, file.type)
  }

  /* Lessons */
  const [lessons, setLessons] = useState<EditorLesson[]>(
    existingLessons.map((l) => ({
      tempId: l.id,
      title: l.title,
      description: l.description ?? "",
      type: l.type === "live" ? "video" : l.type,
      thumbnailUrl: l.thumbnailUrl ?? "",
      videoUrl: l.videoUrl ?? "",
      content: l.content ?? "",
      duration: l.duration ? l.duration.toString() : "",
      autoDuration: true,
      isFree: l.isFree,
      minPackageKey: l.minPackageKey ?? "",
    }))
  )
  // Tiers this course sells, in ladder order — the only valid lesson tiers.
  const soldTiers = ladderActive ? PACKAGE_KEYS.filter((k) => packages.some((p) => p.enabled && p.key === k)) : []
  const tierItems = [
    { value: "everyone", label: "Everyone" },
    ...soldTiers.map((k) => ({ value: k, label: `${PACKAGE_LABEL[k]} and up` })),
  ]
  const orphanedTierLessons = lessons.filter(
    (l) => l.minPackageKey !== "" && !soldTiers.includes(l.minPackageKey)
  ).length
  const [expandedLesson, setExpandedLesson] = useState<string | null>(null)

  function addNewLesson() {
    const lesson = emptyLesson()
    setLessons((prev) => [...prev, lesson])
    setExpandedLesson(lesson.tempId)
  }

  function updateLesson(tempId: string, updates: Partial<EditorLesson>) {
    setLessons((prev) =>
      prev.map((l) => (l.tempId === tempId ? { ...l, ...updates } : l))
    )
  }

  function removeLesson(tempId: string) {
    setLessons((prev) => prev.filter((l) => l.tempId !== tempId))
    if (expandedLesson === tempId) setExpandedLesson(null)
  }

  /* ─── Render ─── */
  return (
    <div className="flex h-[calc(100svh-1px)] flex-col">
      {/* ─── Top Bar ─── */}
      <header className="flex h-14 items-center justify-between border-b px-5 shrink-0 bg-background z-10">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            render={<Link href={returnTo} />}
          >
            <ChevronLeftIcon  size={16} />
            Courses
          </Button>
          <Separator orientation="vertical" className="!h-4" />
          <span className="text-14 font-semibold">
            {isEdit ? "Edit Course" : "Create New Course"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary" className="text-[10px] capitalize">
            {status}
          </Badge>
          {review.status === "pending" && (
            <Badge variant="outline" className="text-[10px]">
              In review
            </Badge>
          )}
          <form action={formAction} data-editor-form>
            {isEdit && (
              <input type="hidden" name="courseId" value={course.id} />
            )}
            <input type="hidden" name="title" value={title} />
            <input type="hidden" name="description" value={description} />
            <input type="hidden" name="shortDescription" value={shortDescription} />
            <input type="hidden" name="thumbnailUrl" value={thumbnailUrl} />
            <input type="hidden" name="level" value={level} />
            <input type="hidden" name="school" value={school} />
            <input type="hidden" name="pricing" value="paid" />
            <input type="hidden" name="price" value={effectivePrice} />
            <input type="hidden" name="packages" value={JSON.stringify(packages.map(toCoursePackage))} />
            <input type="hidden" name="status" value={status} />
            {/* The status this editor opened with: the server keeps a newer one set elsewhere unless this editor changed it. */}
            {course?.status && <input type="hidden" name="loadedStatus" value={course.status} />}
            <input type="hidden" name="whatYouWillLearn" value={JSON.stringify(objectives)} />
            <input type="hidden" name="requirements" value={JSON.stringify(requirements)} />
            <input type="hidden" name="targetAudience" value={JSON.stringify(audience)} />
            <input type="hidden" name="availableAt" value={localInputToIso(availableAtLocal)} />
            <input type="hidden" name="preEnrollEnabled" value={preEnrollEnabled ? "true" : "false"} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="communityUrl" value={communityUrl} />
            <input type="hidden" name="format" value={kind === "marketplace" ? format : ""} />
            <input type="hidden" name="productFile" value={JSON.stringify(fileFormat ? productFile : null)} />
            <input type="hidden" name="submitForReview" value={submitForReview ? "true" : "false"} />
            <input
              type="hidden"
              name="lessons"
              value={JSON.stringify(fileFormat ? [] : lessons)}
            />

            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-brand-solid px-4 text-14 font-semibold text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90 disabled:opacity-50"
              >
                {isPending ? "Saving…" : "Save"}
                <ChevronDownIcon  size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={4}>
                {/* A seller never publishes: an admin does, on approval. A
                    live course keeps its status as they save; anything else is
                    a draft until it is submitted for review. */}
                {sellerMode && status === "published" && (
                  <DropdownMenuItem
                    className="text-14 gap-2"
                    onClick={() => {
                      setSubmitForReview(false)
                      requestAnimationFrame(() => {
                        document.querySelector<HTMLFormElement>("[data-editor-form]")?.requestSubmit()
                      })
                    }}
                  >
                    <CheckIcon size={14} />
                    Save changes
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  className="text-14 gap-2"
                  onClick={() => {
                    setStatus("draft")
                    setSubmitForReview(false)
                    requestAnimationFrame(() => {
                      const form = document.querySelector<HTMLFormElement>(
                        "[data-editor-form]"
                      )
                      form?.requestSubmit()
                    })
                  }}
                >
                  <SquarePenIcon  size={14} />
                  {sellerMode && status === "published" ? "Unpublish (save as draft)" : "Save as Draft"}
                </DropdownMenuItem>
                {sellerMode && status !== "published" && review.status !== "pending" && (
                  <DropdownMenuItem
                    className="text-14 gap-2"
                    onClick={() => {
                      setStatus("draft")
                      setSubmitForReview(true)
                      requestAnimationFrame(() => {
                        document.querySelector<HTMLFormElement>("[data-editor-form]")?.requestSubmit()
                      })
                    }}
                  >
                    <SendIcon size={14} />
                    Save &amp; submit for review
                  </DropdownMenuItem>
                )}
                {!sellerMode && (
                  <DropdownMenuItem
                    className="text-14 gap-2"
                    onClick={() => {
                      setStatus("published")
                      requestAnimationFrame(() => {
                        const form = document.querySelector<HTMLFormElement>(
                          "[data-editor-form]"
                        )
                        form?.requestSubmit()
                      })
                    }}
                  >
                    <CheckIcon  size={14} />
                    Save &amp; Publish
                  </DropdownMenuItem>
                )}
                {/* Suspend/close are admin verbs — the server enforces this
                    too; hiding them here just keeps the instructor menu honest. */}
                {adminMode &&
                  (["suspended", "closed"] as const).map((s) => (
                    <DropdownMenuItem
                      key={s}
                      className="text-14 gap-2"
                      onClick={() => {
                        setStatus(s)
                        requestAnimationFrame(() => {
                          const form = document.querySelector<HTMLFormElement>(
                            "[data-editor-form]"
                          )
                          form?.requestSubmit()
                        })
                      }}
                    >
                      <SquarePenIcon size={14} />
                      {s === "suspended" ? "Save & Suspend" : "Save & Close"}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </form>
        </div>
      </header>

      {/* ─── Error banner ─── */}
      {(state.error || Object.keys(state.fieldErrors).length > 0) && (
        <div className="bg-destructive/10 border-b border-destructive/20 px-5 py-2 text-12 text-destructive">
          {state.error ??
            Object.values(state.fieldErrors).join(" · ")}
        </div>
      )}

      {/* ─── 3-Column Layout ─── */}
      {/* 2026-11-12: on a phone the columns were three small scroll boxes (the details column
          ~370px tall, the bottom nav over the curriculum). Below lg the columns now scroll
          together under the save bar; lg and up are unchanged. */}
      {/* <div className="flex-1 grid grid-cols-1 lg:grid-cols-[1fr_1fr_340px] overflow-hidden"> */}
      <div className="min-h-0 flex-1 grid grid-cols-1 content-start overflow-y-auto lg:content-stretch lg:grid-cols-[1fr_1fr_340px] lg:overflow-hidden">
        {/* ───────── LEFT: Course Details ───────── */}
        {/* <div className="overflow-auto border-r p-5 space-y-4"> */}
        <div className="lg:overflow-auto border-b lg:border-b-0 lg:border-r p-5 space-y-4">
          {kind === "marketplace" && (review.status !== "none" || sellerMode) && (
            <ReviewState review={review} status={status} seller={sellerMode} />
          )}
          {course?.share && <ShareLink url={course.share.url} note={course.share.note} />}

          <SectionDivider label="Course Type" />

          {sellerMode ? (
            <p className="rounded-md border p-3 text-[11px] text-muted-foreground">
              <span className="font-semibold text-foreground">{COURSE_KIND_LABEL.marketplace}</span> — a pre-recorded
              course on the Academy Marketplace, reviewed before it is published.
            </p>
          ) : (
            <div className="space-y-1.5">
              <Label>Course type</Label>
              <Select items={KIND_ITEMS} value={kind} onValueChange={(v) => setKind((v ?? "program") as CourseKind)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {KIND_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                {kind === "program"
                  ? "A school program: live cohorts and plans, listed in its school."
                  : kind === "marketplace"
                    ? "A pre-recorded course on the marketplace, at one price. Faculty courses publish directly."
                    : "A free course on how to use a WorldStreet product, listed on New Economy."}
              </p>
            </div>
          )}

          {kind === "marketplace" && (
            <div className="space-y-1.5">
              <Label>Format</Label>
              <Select items={formatItems} value={format} onValueChange={(v) => setFormat((v ?? "course") as CourseFormat)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {formatItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">
                {FORMAT_BLURB[format]}
                {course?.formatLocked
                  ? isFileFormat(format)
                    ? " Published: it stays a downloadable file."
                    : " Published: it stays lesson-based."
                  : ""}
              </p>
            </div>
          )}

          <SectionDivider label="Basic Information" />

          <div className="space-y-1.5">
            <Label htmlFor="ed-title">Course Title</Label>
            <Input
              id="ed-title"
              placeholder="e.g. Introduction to Cryptocurrency Trading"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ed-desc">Description</Label>
            <Textarea
              id="ed-desc"
              placeholder="What will students learn?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="min-h-24"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ed-short-desc">
              Short description{" "}
              <span className="text-[10px] font-normal text-muted-foreground">
                (course cards · {shortDescription.length}/200)
              </span>
            </Label>
            <Textarea
              id="ed-short-desc"
              placeholder="One or two lines shown on course listings"
              value={shortDescription}
              maxLength={200}
              onChange={(e) => setShortDescription(e.target.value)}
              className="min-h-16"
            />
            {state.fieldErrors.shortDescription && (
              <p className="text-12 text-destructive">{state.fieldErrors.shortDescription}</p>
            )}
          </div>

          <LineListField label="What students will learn" item="Objective" items={objectives} setItems={setObjectives} />
          <LineListField
            label="Requirements"
            helper="What a learner needs before starting"
            item="Requirement"
            items={requirements}
            setItems={setRequirements}
          />
          <LineListField label="Who this program is for" item="Audience line" items={audience} setItems={setAudience} />

          <SectionDivider label="Community" />

          <div className="space-y-1.5">
            <Label htmlFor="ed-community">
              Community link{" "}
              <span className="text-[10px] font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="ed-community"
              type="url"
              inputMode="url"
              placeholder="https://chat.whatsapp.com/…"
              value={communityUrl}
              maxLength={500}
              onChange={(e) => setCommunityUrl(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground">
              Where this course&apos;s learners meet — WhatsApp, Telegram, Discord or WorldStreet Social.
            </p>
            {state.fieldErrors.communityUrl && (
              <p className="text-12 text-destructive">{state.fieldErrors.communityUrl}</p>
            )}
          </div>

          <SectionDivider label="Thumbnail" />

          <MediaUpload
            type="image"
            value={thumbnailUrl}
            onChange={(url) => changeThumbnailUrl(url)}
            onRemove={() => changeThumbnailUrl("")}
            onGetPresignedUrl={getCourseThumbnailPresignedUrl}
          />
          {uploadError && (
            <p className="text-14 text-destructive">{uploadError}</p>
          )}

          <SectionDivider label="Level & Status" />

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Level</Label>
              <Select
                items={LEVEL_ITEMS}
                value={level}
                onValueChange={(v) => setLevel((v ?? "beginner") as typeof level)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="beginner">Beginner</SelectItem>
                  <SelectItem value="intermediate">Intermediate</SelectItem>
                  <SelectItem value="advanced">Advanced</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {kind !== "new-economy" && (
              <div className="space-y-1.5">
                <Label>{kind === "marketplace" ? "Topic (school)" : "School"}</Label>
                <Select
                  items={SCHOOL_ITEMS}
                  value={school || null}
                  onValueChange={(v) => setSchool((v ?? "") as SchoolSlug | "")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose a school" />
                  </SelectTrigger>
                  <SelectContent>
                    {SCHOOLS.map((s) => (
                      <SelectItem value={s.slug} key={s.slug}>{s.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {state.fieldErrors.school && (
                  <p className="text-12 text-destructive">{state.fieldErrors.school}</p>
                )}
              </div>
            )}
            {!sellerMode && (
              <div className="space-y-1.5 col-span-2">
                <Label>Status</Label>
                <Select
                  items={statusItems}
                  value={status}
                  onValueChange={(v) =>
                    setStatus((v ?? "draft") as typeof status)
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="published">Published</SelectItem>
                    {adminMode && <SelectItem value="suspended">Suspended</SelectItem>}
                    {adminMode && <SelectItem value="closed">Closed</SelectItem>}
                    <SelectItem value="archived">Hidden</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          <SectionDivider label="Availability" />

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ed-available-at">Available from</Label>
              <Input
                id="ed-available-at"
                type="datetime-local"
                value={availableAtLocal}
                onChange={(e) => setAvailableAtLocal(e.target.value)}
                className="max-w-[260px]"
              />
              <p className="text-[10px] text-muted-foreground">
                Leave empty to make the course available the moment it is published.
                With a future date, a published course shows as &ldquo;Coming Soon&rdquo;
                with a live countdown, and flips to Live on its own — no further action.
              </p>
              {state.fieldErrors.availableAt && (
                <p className="text-12 text-destructive">{state.fieldErrors.availableAt}</p>
              )}
            </div>

            {availableAtLocal && (
              <div className="flex items-center justify-between rounded-md border p-3">
                <div className="space-y-0.5">
                  <p className="text-14 font-medium">Allow pre-launch enrollment</p>
                  <p className="text-[10px] text-muted-foreground">
                    Customers can enroll free before launch and are asked to pay
                    only once the course is live.
                  </p>
                </div>
                <Switch
                  checked={preEnrollEnabled}
                  onCheckedChange={(v) => setPreEnrollEnabled(Boolean(v))}
                  aria-label="Allow pre-launch enrollment"
                />
              </div>
            )}
          </div>

          <SectionDivider label="Plans" />

          {ladderActive ? (
            <PackageEditor value={packages} onChange={setPackages} error={state.fieldErrors.packages} />
          ) : (
            <p className="rounded-md border p-3 text-[11px] text-muted-foreground">
              {kind === "marketplace" ? "Marketplace" : "New Economy"} courses sell at one price — no plans.
              {packages.length > 0 && (
                <span className="mt-1 block text-warning-text">
                  Saving removes this course&apos;s {packages.length === 1 ? "plan" : `${packages.length} plans`}.
                </span>
              )}
            </p>
          )}
          {ladderActive && orphanedTierLessons > 0 && (
            <p className="text-[11px] text-warning-text">
              {orphanedTierLessons === 1 ? "1 lesson requires" : `${orphanedTierLessons} lessons require`} a plan
              this course no longer sells. Saving opens {orphanedTierLessons === 1 ? "it" : "them"} to every enrolment.
            </p>
          )}

          <SectionDivider label="Pricing" />

          {derivedPrice !== null ? (
            <p className="rounded-md border p-3 text-[11px] text-muted-foreground">
              Set by plans: this course sells from ${derivedPrice} — the cheapest enabled tier, at the
              Academy&apos;s price list, with each plan&apos;s regular price struck through beside it.
            </p>
          ) : (
          <div className="space-y-3">
            {ladderActive && (
              <p className="text-[11px] text-warning-text">
                Academy programs sell through their plans at the price list ({PROGRAM_PRICE_LIST_LINE}).
                Turn on at least one plan above. No course on the Academy is free.
              </p>
            )}
            {!ladderActive && (
              <div className="space-y-1.5">
                <Label htmlFor="ed-price">Price (USD)</Label>
                <div className="relative max-w-[180px]">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-14 text-muted-foreground">
                    $
                  </span>
                  <Input
                    id="ed-price"
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    placeholder="49"
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="pl-7"
                  />
                </div>
                <p className="text-[10px] text-muted-foreground">
                  {kind === "marketplace" && splitNote ? splitNote : "Platform takes 15% commission"}
                </p>
              </div>
            )}
          </div>
          )}
        </div>

        {/* ───────── CENTER: Curriculum ───────── */}
        {/* <div className="overflow-auto border-r p-5 space-y-3"> */}
        <div className="lg:overflow-auto lg:border-r p-5 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-5 space-y-3">
          {fileFormat ? (
            <>
              <SectionDivider label="Product file" />
              {lessons.length > 0 && (
                <p className="text-12 text-warning-text">
                  Saving removes this draft&apos;s {lessons.length === 1 ? "1 lesson" : `${lessons.length} lessons`}. A{" "}
                  {FORMAT_LABEL[format].toLowerCase()} is one file, with no lessons.
                </p>
              )}
              <ProductFileField value={productFile} onChange={setProductFile} format={format as "template" | "guide"} />
            </>
          ) : (
            <>
          <SectionDivider label="Curriculum" />

          {lessons.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line-subtle">
              <EmptyState
                art={<ArtCourses />}
                title="No lessons yet"
                description="Start building your curriculum with the button below."
              />
            </div>
          ) : (
            /* ── Simple lesson list ── */
            <div className="space-y-2">
              {lessons.map((lesson, i) => {
                const isExpanded = expandedLesson === lesson.tempId
                const dur = parseInt(lesson.duration) || 0

                return (
                  <div key={lesson.tempId}>
                    {/* ── Collapsible lesson card ── */}
                    <Collapsible
                      open={isExpanded}
                      onOpenChange={(open) =>
                        setExpandedLesson(open ? lesson.tempId : null)
                      }
                    >
                      {/* Trigger header */}
                      <CollapsibleTrigger
                        className={cn(
                          "w-full flex items-center gap-2.5 px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer hover:bg-muted/30",
                          isExpanded && "rounded-b-none border-b-0 bg-muted/10"
                        )}
                      >
                        <span className="text-[11px] tabular-nums font-semibold text-muted-foreground w-5 text-center shrink-0">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="text-14 font-medium truncate">
                            {lesson.title || "Untitled Lesson"}
                          </p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <RenderIcon icon={typeIcons[lesson.type]}
                              
                              size={12}
                              className="text-muted-foreground" />
                            <span className="text-[11px] text-muted-foreground capitalize">
                              {lesson.type}
                            </span>
                            {dur > 0 && (
                              <>
                                <span className="text-[11px] text-muted-foreground">
                                  ·
                                </span>
                                <span className="text-[11px] text-muted-foreground">
                                  {formatDurationTimecode(dur)}
                                </span>
                              </>
                            )}
                            {lesson.isFree && (
                              <Badge
                                variant="outline"
                                className="text-[9px] px-1 py-0 ml-1"
                              >
                                Free
                              </Badge>
                            )}
                          </div>
                        </div>
                        <ChevronDownIcon
                          
                          size={16}
                          className={cn(
                            "text-muted-foreground transition-transform duration-[var(--ws-duration-standard)] shrink-0",
                            isExpanded && "rotate-180"
                          )} />
                      </CollapsibleTrigger>

                      {/* Expanded form */}
                      <CollapsibleContent>
                        <div className="border-x border-b rounded-b-lg bg-muted/10 p-3 space-y-3">
                          {/* Title */}
                          <div className="space-y-1.5">
                            <Label>Title</Label>
                            <Input
                              placeholder="Lesson title"
                              value={lesson.title}
                              onChange={(e) =>
                                updateLesson(lesson.tempId, {
                                  title: e.target.value,
                                })
                              }
                            />
                          </div>

                          {/* Description */}
                          <div className="space-y-1.5">
                            <Label>Description</Label>
                            <Textarea
                              placeholder="Brief overview of this lesson"
                              className="min-h-14"
                              value={lesson.description}
                              onChange={(e) =>
                                updateLesson(lesson.tempId, {
                                  description: e.target.value,
                                })
                              }
                            />
                          </div>

                          {/* Type, then the length (hours and minutes need a row of their own) */}
                          <div className="grid gap-3">
                            <div className="space-y-1.5">
                              <Label>Type</Label>
                              <Select
                                value={lesson.type}
                                onValueChange={(v) =>
                                  updateLesson(lesson.tempId, {
                                    type: (v ?? "video") as EditorLesson["type"],
                                  })
                                }
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="video">Video</SelectItem>
                                  <SelectItem value="text">Text</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1.5">
                              <Label>{lesson.type === "video" ? "Video length" : "Reading time"}</Label>
                              {/* Hours and minutes, stored in seconds. Typing turns auto-detect off. */}
                              <div className="flex items-center gap-1.5">
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={24}
                                  placeholder="0"
                                  aria-label="Hours"
                                  value={partsFromLength(dur).hours}
                                  onChange={(e) =>
                                    updateLesson(lesson.tempId, {
                                      duration: lengthFromParts(e.target.value, partsFromLength(dur).minutes),
                                      autoDuration: false,
                                    })
                                  }
                                  className="w-16 tabular-nums"
                                />
                                <span className="text-12 text-muted-foreground">h</span>
                                <Input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  max={59}
                                  placeholder="0"
                                  aria-label="Minutes"
                                  value={partsFromLength(dur).minutes}
                                  onChange={(e) =>
                                    updateLesson(lesson.tempId, {
                                      duration: lengthFromParts(partsFromLength(dur).hours, e.target.value),
                                      autoDuration: false,
                                    })
                                  }
                                  className="w-16 tabular-nums"
                                />
                                <span className="text-12 text-muted-foreground">m</span>
                              </div>
                              {/* Auto-detect from video checkbox */}
                              {lesson.type === "video" && (
                                <label className="flex items-center gap-2 cursor-pointer mt-1">
                                  <Checkbox
                                    checked={lesson.autoDuration}
                                    onCheckedChange={(checked) =>
                                      updateLesson(lesson.tempId, {
                                        autoDuration: !!checked,
                                      })
                                    }
                                  />
                                  <span className="text-[11px] text-muted-foreground">
                                    Auto-detect from video
                                  </span>
                                </label>
                              )}
                            </div>
                          </div>

                          {/* Minimum package (spec §6 ladder gating) — only tiers the course sells */}
                          {soldTiers.length > 0 && (
                            <div className="space-y-1.5">
                              <Label>Minimum plan</Label>
                              <Select
                                items={tierItems}
                                value={lesson.minPackageKey && soldTiers.includes(lesson.minPackageKey) ? lesson.minPackageKey : "everyone"}
                                onValueChange={(v) =>
                                  updateLesson(lesson.tempId, {
                                    minPackageKey: v && v !== "everyone" ? (v as PackageKey) : "",
                                  })
                                }
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="everyone">Everyone</SelectItem>
                                  {soldTiers.map((k) => (
                                    <SelectItem key={k} value={k}>
                                      {PACKAGE_LABEL[k]} and up
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <p className="text-[10px] text-muted-foreground">
                                Lowest tier that can open this lesson. Everyone also covers every existing enrolment.
                              </p>
                            </div>
                          )}

                          {/* Lesson Thumbnail */}
                          <MediaUpload
                            type="image"
                            label="Lesson Thumbnail"
                            value={lesson.thumbnailUrl}
                            onChange={(url) =>
                              updateLesson(lesson.tempId, {
                                thumbnailUrl: url,
                              })
                            }
                            onRemove={() =>
                              updateLesson(lesson.tempId, {
                                thumbnailUrl: "",
                              })
                            }
                            onGetPresignedUrl={getLessonThumbnailPresignedUrl}
                            compact
                          />

                          {/* Video Upload */}
                          {lesson.type === "video" && (
                            <MediaUpload
                              type="video"
                              label="Video File"
                              value={lesson.videoUrl}
                              onChange={(url) =>
                                updateLesson(lesson.tempId, {
                                  videoUrl: url,
                                })
                              }
                              onRemove={() =>
                                updateLesson(lesson.tempId, { videoUrl: "" })
                              }
                              onGetPresignedUrl={getLessonVideoPresignedUrl}
                              onDurationDetected={(seconds) => {
                                if (lesson.autoDuration) {
                                  updateLesson(lesson.tempId, {
                                    duration: seconds.toString(),
                                  })
                                }
                              }}
                              compact
                            />
                          )}

                          {/* Text Content Editor */}
                          {lesson.type === "text" && (
                            <div className="space-y-1.5">
                              <Label>Lesson Content</Label>
                              <RichTextEditor
                                value={lesson.content}
                                onChange={(html) =>
                                  updateLesson(lesson.tempId, {
                                    content: html,
                                  })
                                }
                                placeholder="Write your lesson content here..."
                              />
                            </div>
                          )}

                          {/* Free preview toggle */}
                          <div className="flex items-center justify-between rounded-lg border bg-background px-3 py-2.5">
                            <div className="space-y-0.5">
                              <Label className="text-12 font-medium">
                                Free Preview
                              </Label>
                              <p className="text-[10px] text-muted-foreground">
                                Allow students to preview this lesson for free
                              </p>
                            </div>
                            <Switch
                              checked={lesson.isFree}
                              onCheckedChange={(checked) =>
                                updateLesson(lesson.tempId, {
                                  isFree: checked,
                                })
                              }
                            />
                          </div>

                          <Separator />

                          <div className="flex items-center justify-end">
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => removeLesson(lesson.tempId)}
                            >
                              <Trash2Icon  size={14} />
                              Remove Lesson
                            </Button>
                          </div>
                        </div>
                      </CollapsibleContent>
                    </Collapsible>
                  </div>
                )
              })}
            </div>
          )}

          <Button
            variant="outline"
            className="w-full border-dashed"
            onClick={addNewLesson}
          >
            <PlusIcon  size={16} />
            Add Lesson
          </Button>

          {lessons.length > 0 && (
            <div className="pt-1">
              <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                <span>
                  {lessons.length} lesson{lessons.length !== 1 ? "s" : ""}
                </span>
                <span>·</span>
                <span>
                  {formatDurationHuman(
                    lessons.reduce(
                      (s, l) => s + (parseInt(l.duration) || 0),
                      0
                    )
                  )}{" "}
                  total
                </span>
              </div>
            </div>
          )}
            </>
          )}
        </div>

        {/* ───────── RIGHT: Preview ───────── */}
        <div className="overflow-auto p-5 space-y-4 bg-muted/10 hidden lg:block">
          <div className="flex items-center gap-2">
            <EyeIcon
              
              size={14}
              className="text-muted-foreground" />
            <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
              Student Preview
            </span>
          </div>

          {/* Card Preview */}
          <Card className="overflow-hidden">
            <div className="aspect-video w-full bg-muted relative overflow-hidden">
              {thumbnailUrl && !previewError ? (
                <Image
                  src={thumbnailUrl}
                  alt="Preview"
                  fill
                  className="object-cover"
                  sizes="320px"
                  onError={() => setPreviewError(true)}
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="text-muted-foreground/40 text-12">
                    No thumbnail
                  </span>
                </div>
              )}
              <Badge
                className="absolute top-2.5 left-2.5 text-[10px] z-10 shadow-raised"
                variant="secondary"
              >
                {Number(effectivePrice) > 0 ? `$${effectivePrice}` : "No price yet"}
              </Badge>
            </div>
            <CardContent className="p-3.5 space-y-2">
              <Badge variant="secondary" className="text-[10px] capitalize">
                {level}
              </Badge>
              <h3 className="font-semibold text-14 leading-[1.375] line-clamp-2">
                {title || "Course Title"}
              </h3>
              <p className="text-12 text-muted-foreground line-clamp-2">
                {description || "Course description will appear here."}
              </p>
              <div className="flex items-center justify-between pt-2 border-t text-12 text-muted-foreground">
                {/* 2026-11-12: the name learners see (courseCredit: the Academy for programs, the
                    owner for a marketplace course), not the signed-in editor's. Was:
                <div className="flex items-center gap-2">
                  <Avatar size="sm">
                    {user.avatarUrl && (
                      <AvatarImage
                        src={user.avatarUrl}
                        alt={`${user.firstName} ${user.lastName}`}
                      />
                    )}
                    <AvatarFallback>{user.firstName[0]}{user.lastName[0]}</AvatarFallback>
                  </Avatar>
                  <span>{user.firstName} {user.lastName}</span>
                </div> */}
                <div className="flex min-w-0 items-center gap-2">
                  <Avatar size="sm">
                    {previewCredit.avatarUrl && <AvatarImage src={previewCredit.avatarUrl} alt={previewCredit.name} />}
                    <AvatarFallback>{previewCredit.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <span className="truncate">{previewCredit.name}</span>
                </div>
                <span>{lessons.length} lessons</span>
              </div>
            </CardContent>
          </Card>

          {/* Lesson List Preview */}
          {lessons.length > 0 && (
            <>
              <SectionDivider label="Lesson Preview" />
              <div className="space-y-0">
                {lessons.map((lesson, i) => (
                  <div
                    key={lesson.tempId}
                    className="flex items-center gap-3 py-2 border-b border-dashed border-border last:border-b-0"
                  >
                    {/* Thumbnail with number badge */}
                    <div className="relative w-12 h-8 rounded-xs overflow-hidden shrink-0 bg-muted">
                      {lesson.thumbnailUrl ? (
                        <Image
                          src={lesson.thumbnailUrl}
                          alt={lesson.title}
                          fill
                          className="object-cover"
                          sizes="48px"
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center bg-muted">
                          <RenderIcon icon={typeIcons[lesson.type]} 
                             
                            size={12} 
                            className="text-muted-foreground/50" />
                        </div>
                      )}
                      <div className="absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-[9px] font-semibold text-white">
                        {i + 1}
                      </div>
                    </div>
                    <span className="text-12 truncate flex-1">
                      {lesson.title}
                    </span>
                    {lesson.duration && (
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {formatDurationHuman(parseInt(lesson.duration) || 0)}
                      </span>
                    )}
                    {lesson.isFree && (
                      <Badge
                        variant="outline"
                        className="text-[8px] px-1 py-0 shrink-0"
                      >
                        Free
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}

          {/* Course Stats Preview */}
          <SectionDivider label="Course Info" />
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border p-3 text-center">
              <p className="text-16 font-semibold">{lessons.length}</p>
              <p className="text-[10px] text-muted-foreground">Lessons</p>
            </div>
            <div className="rounded-lg border p-3 text-center">
              <p className="text-16 font-semibold">
                {formatDurationHuman(
                  lessons.reduce(
                    (s, l) => s + (parseInt(l.duration) || 0),
                    0
                  )
                )}
              </p>
              <p className="text-[10px] text-muted-foreground">Duration</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
