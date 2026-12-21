"use server"

import { revalidatePath } from "next/cache"
import { Types, type HydratedDocument } from "mongoose"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import {
  InstructorApplication,
  User,
  Meeting,
  ACTIVE_APPLICATION_STATUSES,
  type ApplicationStatus,
  type IMeetingInvite,
} from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth/actions"
import { requireAdmin, syncRoleToClerk } from "@/lib/auth/admin"
import { notifyUser, notifyAdmins } from "@/lib/notify"
import { createMeeting as createRTKMeeting, addParticipant, closeRoom } from "@/lib/realtime"
import { closeAllAttendance } from "@/lib/attendance"
import { buildInterviewIcs } from "@/lib/ics"
import {
  sendApplicationReceivedEmail,
  sendApplicationDecisionEmail,
  sendInterviewInviteEmail,
  sendTeachingDemoInviteEmail,
  sendNewApplicationAdminEmail,
  sendUnderReviewEmail,
  sendSlotsProposedEmail,
  sendOfficeInterviewInviteEmail,
} from "@/lib/email"
import type {
  ApplicationPassion,
  DemoOutcome,
  IApplicationAnswers,
  IScorecard,
  RejectionReason,
} from "@/lib/db/models"
import { APP_URL } from "@/lib/app-url"
import { BRAND } from "@/lib/brand"
import { SCHOOL_SLUGS, schoolSlugOf, type SchoolSlug } from "@/lib/schools"
import {
  HIRING_OPEN,
  INTERVIEW_LOCATION_MAX,
  INTERVIEW_PREFERENCES,
  type InterviewMode,
  type InterviewPreference,
} from "@/lib/careers"
import { COHORT_TIME_ZONE } from "@/lib/cohort"
import {
  applicationDocumentKeyPrefix,
  generatePresignedDownloadUrl,
  hasPrivateResourceBucket,
  R2_RESOURCE_BUCKET,
} from "@/lib/r2"

const PAGE_SIZE = 20

/** Server actions take any argument: an id is checked as 24-hex before any query (an object is a Mongo operator). */
function isObjectId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{24}$/.test(value)
}

/** An admin's name for audit trails and emails; a blank name falls back to their email, never "". */
function adminLabel(admin: { firstName?: string | null; lastName?: string | null; email?: string | null }): string {
  return `${admin.firstName ?? ""} ${admin.lastName ?? ""}`.trim() || admin.email || "WorldStreet team"
}

/** Longest reviewer note or decision note (2026-11-12): the decision note is emailed. */
const NOTE_MAX = 2000

/** The schema's rejection reasons; checked first, since the decision is written with a targeted update. */
const REJECTION_REASONS: readonly string[] = [
  "not_enough_experience",
  "content_fit",
  "quality_concerns",
  "incomplete_application",
  "other",
]

/** The interview scorecard as a server action may receive it (2026-11-12: NaN scores and any recommendation were stored). */
const ScorecardInput = z.object({
  expertiseDepth: z.number().finite(),
  communication: z.number().finite(),
  productionReadiness: z.number().finite(),
  recommendation: z.enum(["approve", "reject", "unsure"]),
  notes: z.string().max(NOTE_MAX, "Keep the notes under 2,000 characters").optional(),
})

/**
 * A time as the Academy reads it, zone included (2026-11-12). The server runs
 * in UTC, so a bare toLocaleString() printed interview times an hour early,
 * unlabelled, in the applicant's notice and the application's history.
 */
function lagosWhen(at: Date): string {
  return `${at.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: COHORT_TIME_ZONE })} (Lagos time)`
}

/* ═══════════════════════ Shared types ═══════════════════════ */

export type ApplicationAnswersInput = {
  headline: string
  expertise: string[]
  experienceYears: string
  experience: string
  motivation: string
  portfolioUrl?: string
  twitter?: string
  linkedin?: string
  website?: string
  sampleVideoUrl?: string
  cvUrl?: string
  /*
   * Bason's questions (owner meeting, 2026-10-03) — required at submit,
   * optional here because applications from before them don't have them.
   */
  school?: SchoolSlug
  teachingTopic?: string
  passion?: ApplicationPassion
  passionReason?: string
  readyToCommit?: boolean
  /** Optional additional PDF, uploaded like the CV. */
  extraDocumentUrl?: string
  /**
   * 2026-11-12: an uploaded CV / additional PDF, as the private-bucket key
   * getDocumentUploadUrl returned (input only — the views never carry a key).
   * Accepted only inside the applicant's own folder; the URL beside it is then dropped.
   */
  cvKey?: string
  extraDocumentKey?: string
  /** Terms-of-teaching acceptance — required at submit, recorded with a timestamp. */
  termsAccepted?: boolean
  /** Staff hiring (2026-11-05): office, online or either — required at submit, absent on older applications. */
  interviewPreference?: InterviewPreference
}

/** Bason's questions, validated at submit (the form's own constraints, mirrored). */
const TeachingAnswers = z.object({
  school: z.enum(SCHOOL_SLUGS, { error: "Choose the school you'd teach in" }),
  teachingTopic: z
    .string({ error: "Tell us what exactly you'd like to teach" })
    .trim()
    .min(10, "Tell us what exactly you'd like to teach (at least 10 characters)")
    .max(200, "Keep what you'd teach under 200 characters"),
  passion: z.enum(["yes", "somewhat"], { error: "Tell us whether you're passionate about teaching it" }),
  passionReason: z
    .string({ error: "Add a line on why you're passionate about it" })
    .trim()
    .min(10, "Add a line on why (at least 10 characters)")
    .max(200, "Keep why to one line (200 characters)"),
  readyToCommit: z.literal(true, { error: "Confirm you're ready to bring learners to real understanding" }),
})

/** Bason's answers as the applicant and admin views read them — absent on older applications. */
function teachingAnswersView(answers: IApplicationAnswers) {
  return {
    school: schoolSlugOf(answers.school) ?? undefined,
    teachingTopic: answers.teachingTopic || undefined,
    passion: answers.passion ?? undefined,
    passionReason: answers.passionReason || undefined,
    readyToCommit: answers.readyToCommit ?? undefined,
    // 2026-11-12: once the PDF is in the private bucket, the old public link beside it is never shown.
    // extraDocumentUrl: answers.extraDocumentUrl ?? undefined,
    extraDocumentUrl: answers.extraDocumentKey ? undefined : (answers.extraDocumentUrl ?? undefined),
    interviewPreference: answers.interviewPreference ?? undefined,
  }
}

/* ═══════════════════════ Application documents (2026-11-12) ═══════════════════════ */

/**
 * A key getDocumentUploadUrl minted for this user: their own folder, then
 * `<ms timestamp>-<24 hex>.pdf` (lib/r2.ts generateApplicationDocumentKey).
 * The only shape submit accepts — server actions take any argument.
 */
function isUploadedDocumentKey(key: string, userId: string): boolean {
  const prefix = applicationDocumentKeyPrefix(userId)
  return key.startsWith(prefix) && /^\d{10,16}-[a-f0-9]{24}\.pdf$/.test(key.slice(prefix.length))
}

/**
 * A stored key that may be signed for this applicant: inside their folder, one
 * plain file name (also the migration's `migrated-<old name>.pdf`).
 */
function isApplicantDocumentKey(key: unknown, userId: string): key is string {
  if (typeof key !== "string") return false
  const prefix = applicationDocumentKeyPrefix(userId)
  const name = key.slice(prefix.length)
  return key.startsWith(prefix) && /^[A-Za-z0-9._-]{1,200}$/.test(name) && !name.includes("..")
}

/** An uploaded-document key from the form: absent, or one this applicant uploaded. */
const DocumentKeyInput = z.string().max(300).optional()

/** Days a rejected applicant must wait before re-applying. */
const REAPPLY_COOLDOWN_DAYS = 30

export type InterviewInfo = {
  meetingId: string
  scheduledAt: string | null
  /** Deep link into the meetings page waiting room. */
  joinPath: string
}

/**
 * A booked staff tutor interview: a room to join online, or a time and an
 * address at the office (owner, 2026-11-05).
 */
export type ScheduledInterview =
  | ({ mode: "online" } & InterviewInfo)
  | { mode: "office"; scheduledAt: string; location: string }

type InterviewFields = Pick<
  import("@/lib/db/models").IInstructorApplication,
  "interviewMeetingId" | "interviewMode" | "interviewLocation" | "interviewAt" | "slotsMode" | "slotsLocation"
>

/** The booked interview as both the applicant and the admin views read it. */
async function scheduledInterviewOf(app: InterviewFields): Promise<ScheduledInterview | null> {
  if (app.interviewMode === "office") {
    return app.interviewAt
      ? { mode: "office", scheduledAt: new Date(app.interviewAt).toISOString(), location: app.interviewLocation ?? "" }
      : null
  }
  if (!app.interviewMeetingId) return null
  const meeting = await Meeting.findById(app.interviewMeetingId).select("scheduledAt status").lean()
  if (!meeting || meeting.status === "ended") return null
  return {
    mode: "online",
    meetingId: app.interviewMeetingId.toString(),
    scheduledAt: meeting.scheduledAt ? new Date(meeting.scheduledAt).toISOString() : null,
    joinPath: `/dashboard/meetings?join=${app.interviewMeetingId.toString()}`,
  }
}

/**
 * Whether the booked interview has taken place. Approval waits for it: a
 * staff tutor is hired through the interview, never approved on paper alone
 * (owner, 2026-11-05). An online interview counts only once its room was
 * actually opened (`startedAt`) — not a room ended or cancelled unstarted, and
 * not a time that passed with nobody joining. An office interview has no
 * room, so its booked time having come is the only sign there is.
 */
async function interviewHeld(app: InterviewFields): Promise<boolean> {
  if (app.interviewMode === "office") return !!app.interviewAt && new Date(app.interviewAt).getTime() <= Date.now()
  if (!app.interviewMeetingId) return false
  const meeting = await Meeting.findById(app.interviewMeetingId).select("status startedAt").lean()
  return !!meeting && (!!meeting.startedAt || meeting.status === "active")
}

/** Validates how an interview will be held: an office interview needs its address. */
const InterviewPlace = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("online") }),
  z.object({
    mode: z.literal("office"),
    location: z
      .string({ error: "Add the office address for the interview" })
      .trim()
      .min(5, "Add the office address for the interview")
      .max(INTERVIEW_LOCATION_MAX, `Keep the address under ${INTERVIEW_LOCATION_MAX} characters`),
  }),
])
export type InterviewPlaceInput = { mode: InterviewMode; location?: string }
type InterviewPlace = z.infer<typeof InterviewPlace>

/**
 * How the next interview will be held: what the reviewer chose when proposing
 * slots (`slotsMode`; rows from before it read `interviewMode`); online before that.
 */
function plannedInterviewOf(app: InterviewFields): { mode: InterviewMode; location: string | null } {
  const mode = app.slotsMode ?? app.interviewMode
  const location = app.slotsMode ? app.slotsLocation : app.interviewLocation
  return mode === "office" ? { mode: "office", location: location ?? null } : { mode: "online", location: null }
}

export type AdminDemoView = {
  scheduledAt: string | null
  /** Null once the room has ended. */
  joinPath: string | null
  outcome: DemoOutcome | null
  note: string
  decidedAt: string | null
}

export type ProposedSlotView = { at: string; note?: string }

export type MyApplication = {
  id: string
  status: ApplicationStatus
  answers: ApplicationAnswersInput
  decisionNote: string
  history: { status: string; at: string; note?: string }[]
  createdAt: string
  interview: ScheduledInterview | null
  /** How the proposed slots (or the next interview) will be held; online unless a reviewer chose the office. */
  plannedInterview: { mode: InterviewMode; location: string | null }
  /** A reviewer asked for a teaching demonstration (adds a tracker step). */
  demoRequested: boolean
  /** The demonstration room while it hasn't ended — the outcome is never exposed. */
  demo: InterviewInfo | null
  /** Interview slots the admin proposed — the applicant picks one. */
  proposedSlots: ProposedSlotView[]
}

/* ═══════════════════════ Applicant side ═══════════════════════ */

function sanitizeUrl(value?: string): string | null {
  const v = value?.trim()
  if (!v) return null
  if (!/^https?:\/\//i.test(v)) return `https://${v}`
  return v
}

/** 2026-11-12: an empty link, or one that reads as an http(s) address with a dotted host once prefixed (sanitizeUrl). */
function isWebLink(value?: string): boolean {
  const v = sanitizeUrl(value)
  if (!v) return true
  try {
    const url = new URL(v)
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".")
  } catch {
    return false
  }
}

export async function submitInstructorApplication(input: ApplicationAnswersInput) {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "Not authenticated" }

    if (user.role === "INSTRUCTOR" || user.role === "ADMIN") {
      return { success: false, error: "You already have instructor access" }
    }
    // Staff tutors are hired only while a vacancy is open (lib/careers.ts).
    if (!HIRING_OPEN) {
      return { success: false, error: "We aren't hiring staff tutors right now. Watch our careers page for the next vacancy." }
    }
    const interviewPreference = INTERVIEW_PREFERENCES.find((p) => p === input.interviewPreference)
    if (!interviewPreference) {
      return { success: false, error: "Tell us whether you can interview at the office or online" }
    }

    // Validation — mirror the form's constraints server-side.
    const headline = input.headline?.trim() ?? ""
    const experience = input.experience?.trim() ?? ""
    const motivation = input.motivation?.trim() ?? ""
    const expertise = (input.expertise ?? [])
      .map((e) => e.trim())
      .filter(Boolean)
      .slice(0, 8)

    if (headline.length < 10) return { success: false, error: "Headline must be at least 10 characters" }
    if (expertise.length === 0) return { success: false, error: "Add at least one area of expertise" }
    if (experience.length < 50)
      return { success: false, error: "Tell us more about your experience (at least 50 characters)" }
    if (motivation.length < 50)
      return { success: false, error: "Tell us more about your motivation (at least 50 characters)" }
    const teaching = TeachingAnswers.safeParse({
      school: input.school,
      teachingTopic: input.teachingTopic,
      passion: input.passion,
      passionReason: input.passionReason,
      readyToCommit: input.readyToCommit,
    })
    if (!teaching.success) {
      return { success: false, error: teaching.error.issues[0]?.message ?? "Answer every question to continue" }
    }
    if (!input.termsAccepted) {
      return { success: false, error: "Please accept the instructor terms to continue" }
    }
    // 2026-11-12: links were only prefixed, so "not a url" was stored as "https://not a url" and
    // reviewers got a dead link. Each pasted link must now be a web address.
    const links: [string | undefined, string][] = [
      [input.sampleVideoUrl, "sample video"],
      [input.cvKey ? undefined : input.cvUrl, "CV"],
      [input.extraDocumentKey ? undefined : input.extraDocumentUrl, "additional document"],
      [input.portfolioUrl, "portfolio"],
      [input.linkedin, "LinkedIn"],
      [input.twitter, "Twitter / X"],
      [input.website, "website"],
    ]
    for (const [value, label] of links) {
      if (!isWebLink(value)) {
        return { success: false, error: `Check the ${label} link: paste its full address, like https://example.com/…` }
      }
    }
    // Minimum-profile check — reviewer sees a real name, and payments/KYC need one later.
    if (!user.firstName?.trim() || !user.lastName?.trim()) {
      return {
        success: false,
        error: "Add your first and last name to your profile before applying",
      }
    }
    // 2026-11-12: uploaded PDFs arrive as private-bucket keys, accepted only inside this applicant's own folder.
    const cvKeyInput = DocumentKeyInput.safeParse(input.cvKey || undefined)
    const extraKeyInput = DocumentKeyInput.safeParse(input.extraDocumentKey || undefined)
    if (!cvKeyInput.success || (cvKeyInput.data && !isUploadedDocumentKey(cvKeyInput.data, user.id))) {
      return { success: false, error: "Upload your CV again" }
    }
    if (!extraKeyInput.success || (extraKeyInput.data && !isUploadedDocumentKey(extraKeyInput.data, user.id))) {
      return { success: false, error: "Upload your additional document again" }
    }
    const cvKey = cvKeyInput.data ?? null
    const extraDocumentKey = extraKeyInput.data ?? null
    if ((cvKey || extraDocumentKey) && !hasPrivateResourceBucket()) {
      return { success: false, error: "PDF uploads aren't available right now. Paste a link to your document instead." }
    }

    const existing = await InstructorApplication.findOne({
      user: user.id,
      status: { $in: ACTIVE_APPLICATION_STATUSES },
    })
    if (existing) {
      return { success: false, error: "You already have an application in review" }
    }

    // Re-apply cooldown after a rejection.
    const lastRejected = await InstructorApplication.findOne({ user: user.id, status: "rejected" })
      .sort({ decidedAt: -1 })
      .select("decidedAt")
      .lean()
    if (lastRejected?.decidedAt) {
      const eligibleAt = new Date(
        new Date(lastRejected.decidedAt).getTime() + REAPPLY_COOLDOWN_DAYS * 24 * 3600 * 1000
      )
      if (eligibleAt.getTime() > Date.now()) {
        return {
          success: false,
          // 2026-11-12: the day as Lagos reads it, not the server's UTC day.
          // error: `You can re-apply from ${eligibleAt.toLocaleDateString("en-US", { dateStyle: "medium" })}`,
          error: `You can re-apply from ${eligibleAt.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: COHORT_TIME_ZONE })}`,
        }
      }
    }

    const application = await InstructorApplication.create({
      user: user.id,
      status: "submitted",
      answers: {
        headline,
        expertise,
        experienceYears: input.experienceYears?.trim() ?? "",
        experience,
        motivation,
        portfolioUrl: sanitizeUrl(input.portfolioUrl),
        twitter: sanitizeUrl(input.twitter),
        linkedin: sanitizeUrl(input.linkedin),
        website: sanitizeUrl(input.website),
        sampleVideoUrl: sanitizeUrl(input.sampleVideoUrl),
        // 2026-11-12: an uploaded PDF is stored as its private key, and a link beside it is dropped.
        // cvUrl: sanitizeUrl(input.cvUrl),
        cvUrl: cvKey ? null : sanitizeUrl(input.cvUrl),
        ...teaching.data,
        // extraDocumentUrl: sanitizeUrl(input.extraDocumentUrl),
        extraDocumentUrl: extraDocumentKey ? null : sanitizeUrl(input.extraDocumentUrl),
        ...(cvKey ? { cvKey } : {}),
        ...(extraDocumentKey ? { extraDocumentKey } : {}),
        interviewPreference,
      },
      termsAcceptedAt: new Date(),
      history: [
        {
          status: "submitted",
          at: new Date(),
          by: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim(),
        },
      ],
    })

    await User.findByIdAndUpdate(user.id, { $set: { instructorStatus: "applied" } })

    // Fire-and-forget: bell + email for admins, email receipt for the applicant.
    void notifyAdmins({
      type: "application",
      title: "New staff tutor application",
      body: `${user.firstName ?? ""} ${user.lastName ?? ""} applied: "${headline}"`.trim(),
      href: `/admin/applications/${application._id.toString()}`,
    })
    void (async () => {
      const admins = await User.find({ role: "ADMIN" }).select("email").lean()
      const reviewUrl = `${APP_URL}/admin/applications/${application._id.toString()}`
      await Promise.allSettled(
        admins
          .filter((a) => a.email && !a.email.endsWith("@users.noemail"))
          .map((a) =>
            sendNewApplicationAdminEmail(a.email, {
              applicantName: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim(),
              applicantAvatarUrl: user.avatarUrl ?? undefined,
              headline,
              reviewUrl,
            })
          )
      )
    })()
    void sendApplicationReceivedEmail(user.email, {
      applicantName: user.firstName || "there",
      applicantAvatarUrl: user.avatarUrl ?? undefined,
      statusUrl: `${APP_URL}/dashboard/become-instructor`,
    })

    revalidatePath("/dashboard/become-instructor")
    return { success: true, applicationId: application._id.toString() }
  } catch (error) {
    // Unique-index race: two tabs submitting at once.
    if ((error as { code?: number })?.code === 11000) {
      return { success: false, error: "You already have an application in review" }
    }
    console.error("Submit application error:", error)
    return { success: false, error: "Failed to submit application" }
  }
}

export async function getMyInstructorApplication(): Promise<MyApplication | null> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return null

    const app = await InstructorApplication.findOne({ user: user.id })
      .sort({ createdAt: -1 })
      .lean()
    if (!app) return null

    // Interview details when one is scheduled (or already live), online or at the office.
    const interview = await scheduledInterviewOf(app)

    // Teaching demonstration room, read the same way.
    let demo: InterviewInfo | null = null
    if (app.demo?.meetingId) {
      const demoMeeting = await Meeting.findById(app.demo.meetingId).select("scheduledAt status").lean()
      if (demoMeeting && demoMeeting.status !== "ended") {
        demo = {
          meetingId: app.demo.meetingId.toString(),
          scheduledAt: demoMeeting.scheduledAt ? new Date(demoMeeting.scheduledAt).toISOString() : null,
          joinPath: `/dashboard/meetings?join=${app.demo.meetingId.toString()}`,
        }
      }
    }

    return {
      id: app._id.toString(),
      status: app.status,
      answers: {
        headline: app.answers.headline,
        expertise: app.answers.expertise ?? [],
        experienceYears: app.answers.experienceYears ?? "",
        experience: app.answers.experience,
        motivation: app.answers.motivation,
        portfolioUrl: app.answers.portfolioUrl ?? undefined,
        twitter: app.answers.twitter ?? undefined,
        linkedin: app.answers.linkedin ?? undefined,
        website: app.answers.website ?? undefined,
        sampleVideoUrl: app.answers.sampleVideoUrl ?? undefined,
        // 2026-11-12: once the CV is in the private bucket, the old public link beside it is never shown.
        // cvUrl: app.answers.cvUrl ?? undefined,
        cvUrl: app.answers.cvKey ? undefined : (app.answers.cvUrl ?? undefined),
        ...teachingAnswersView(app.answers),
      },
      decisionNote: app.decisionNote ?? "",
      history: (app.history ?? []).map((h) => ({
        status: h.status,
        at: new Date(h.at).toISOString(),
        note: h.note,
      })),
      createdAt: app.createdAt.toISOString(),
      interview,
      plannedInterview: plannedInterviewOf(app),
      demoRequested: Boolean(app.demo?.requested),
      demo,
      proposedSlots:
        // Slots are only actionable before an interview is locked in.
        !interview && ACTIVE_APPLICATION_STATUSES.includes(app.status)
          ? (app.proposedSlots ?? [])
              .filter((s) => new Date(s.at).getTime() > Date.now())
              .map((s) => ({ at: new Date(s.at).toISOString(), note: s.note }))
          : [],
    }
  } catch (error) {
    console.error("Get my application error:", error)
    return null
  }
}

export async function withdrawInstructorApplication() {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "Not authenticated" }

    const app = await InstructorApplication.findOne({
      user: user.id,
      status: { $in: ACTIVE_APPLICATION_STATUSES },
    })
    if (!app) return { success: false, error: "No active application to withdraw" }

    app.status = "withdrawn"
    app.history.push({
      status: "withdrawn",
      at: new Date(),
      by: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim(),
    })
    await app.save()

    await User.findByIdAndUpdate(user.id, { $set: { instructorStatus: "none" } })

    revalidatePath("/dashboard/become-instructor")
    return { success: true }
  } catch (error) {
    console.error("Withdraw application error:", error)
    return { success: false, error: "Failed to withdraw application" }
  }
}

/* ═══════════════════════ Admin side ═══════════════════════ */

export type AdminApplicationRow = {
  id: string
  applicantId: string
  applicantName: string
  applicantEmail: string
  applicantAvatar: string | null
  headline: string
  expertise: string[]
  status: ApplicationStatus
  createdAt: string
  assignedToName: string
  /** Waiting > 48h with nobody on it. */
  overdue: boolean
}

export async function adminListApplications(filters?: {
  status?: ApplicationStatus | "all" | "active"
  page?: number
  /** Only applications assigned to the calling admin. */
  mine?: boolean
  /** Case-insensitive match on expertise tags. */
  expertise?: string
}): Promise<{
  applications: AdminApplicationRow[]
  total: number
  page: number
  pageCount: number
  counts: Record<string, number>
}> {
  const empty = { applications: [], total: 0, page: 1, pageCount: 1, counts: {} }
  try {
    await connectDB()
    const admin = await requireAdmin()

    // A browser-sent page: anything but a whole number from 1 is the first page (NaN and 0 reach skip() otherwise).
    const requested = Math.floor(Number(filters?.page))
    const page = Number.isSafeInteger(requested) && requested >= 1 ? requested : 1
    const query: Record<string, unknown> = {}
    if (filters?.status === "active") {
      query.status = { $in: ACTIVE_APPLICATION_STATUSES }
    } else if (filters?.status && filters.status !== "all") {
      query.status = filters.status
    }
    if (filters?.mine) query.assignedTo = admin.id
    if (filters?.expertise?.trim()) {
      query["answers.expertise"] = new RegExp(
        filters.expertise.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i"
      )
    }

    const [rows, total, countsAgg] = await Promise.all([
      InstructorApplication.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("user", "firstName lastName email avatarUrl")
        .lean(),
      InstructorApplication.countDocuments(query),
      InstructorApplication.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ])

    const counts: Record<string, number> = {}
    for (const g of countsAgg as { _id: string; count: number }[]) counts[g._id] = g.count

    return {
      applications: rows.map((a) => {
        const applicant = a.user as unknown as {
          _id?: { toString(): string }
          firstName?: string
          lastName?: string
          email?: string
          avatarUrl?: string | null
        } | null
        return {
          id: a._id.toString(),
          applicantId: applicant?._id?.toString() ?? "",
          applicantName: applicant
            ? `${applicant.firstName ?? ""} ${applicant.lastName ?? ""}`.trim() || "Unknown"
            : "Unknown",
          applicantEmail: applicant?.email ?? "",
          applicantAvatar: applicant?.avatarUrl ?? null,
          headline: a.answers?.headline ?? "",
          expertise: a.answers?.expertise ?? [],
          status: a.status,
          createdAt: a.createdAt.toISOString(),
          assignedToName: a.assignedToName ?? "",
          overdue:
            a.status === "submitted" &&
            !a.assignedTo &&
            Date.now() - new Date(a.createdAt).getTime() > 48 * 3600 * 1000,
        }
      }),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      counts,
    }
  } catch (error) {
    console.error("Admin list applications error:", error)
    return empty
  }
}

export type ScorecardView = {
  expertiseDepth: number
  communication: number
  productionReadiness: number
  recommendation: "approve" | "reject" | "unsure"
  notes: string
  byName: string
  at: string
}

export type AdminApplicationDetail = AdminApplicationRow & {
  answers: ApplicationAnswersInput
  reviewerNotes: { byName: string; note: string; at: string }[]
  decisionNote: string
  rejectionReason: string
  decidedAt: string | null
  history: { status: string; at: string; by?: string; note?: string }[]
  applicantJoinedAt: string | null
  applicantEnrollments: number
  interview: ScheduledInterview | null
  plannedInterview: { mode: InterviewMode; location: string | null }
  /** The interview's time has come (or its room was opened) — approval waits for it. */
  interviewHeld: boolean
  proposedSlots: ProposedSlotView[]
  scorecard: ScorecardView | null
  termsAcceptedAt: string | null
  /** Null means a teaching demonstration was never requested. */
  demo: AdminDemoView | null
  /**
   * 2026-11-12: which uploaded PDFs are held in the private bucket. Each opens
   * through getApplicationDocumentUrl (a 5-minute signed link); the key itself
   * never leaves the server. False with a URL in `answers` = a pasted link or a
   * legacy public upload not yet moved.
   */
  documents: { cv: boolean; extra: boolean }
}

export async function adminGetApplication(applicationId: string): Promise<AdminApplicationDetail | null> {
  try {
    await connectDB()
    await requireAdmin()
    if (!isObjectId(applicationId)) return null

    const a = await InstructorApplication.findById(applicationId)
      .populate("user", "firstName lastName email avatarUrl createdAt")
      .lean()
    if (!a) return null

    const applicant = a.user as unknown as {
      _id?: { toString(): string }
      firstName?: string
      lastName?: string
      email?: string
      avatarUrl?: string | null
      createdAt?: Date
    } | null

    const { Enrollment } = await import("@/lib/db/models")
    const applicantEnrollments = applicant?._id
      ? await Enrollment.countDocuments({ user: applicant._id })
      : 0

    const [interview, held] = await Promise.all([scheduledInterviewOf(a), interviewHeld(a)])

    let demo: AdminDemoView | null = null
    if (a.demo) {
      const demoMeeting = a.demo.meetingId
        ? await Meeting.findById(a.demo.meetingId).select("scheduledAt status").lean()
        : null
      const demoMeetingId = a.demo.meetingId?.toString() ?? null
      demo = {
        scheduledAt: demoMeeting?.scheduledAt ? new Date(demoMeeting.scheduledAt).toISOString() : null,
        joinPath:
          demoMeeting && demoMeetingId && demoMeeting.status !== "ended"
            ? `/dashboard/meetings?join=${demoMeetingId}`
            : null,
        outcome: a.demo.outcome ?? null,
        note: a.demo.note ?? "",
        decidedAt: a.demo.decidedAt ? new Date(a.demo.decidedAt).toISOString() : null,
      }
    }

    return {
      id: a._id.toString(),
      applicantId: applicant?._id?.toString() ?? "",
      applicantName: applicant
        ? `${applicant.firstName ?? ""} ${applicant.lastName ?? ""}`.trim() || "Unknown"
        : "Unknown",
      applicantEmail: applicant?.email ?? "",
      applicantAvatar: applicant?.avatarUrl ?? null,
      headline: a.answers?.headline ?? "",
      expertise: a.answers?.expertise ?? [],
      status: a.status,
      createdAt: a.createdAt.toISOString(),
      assignedToName: a.assignedToName ?? "",
      overdue:
        a.status === "submitted" &&
        !a.assignedTo &&
        Date.now() - new Date(a.createdAt).getTime() > 48 * 3600 * 1000,
      answers: {
        headline: a.answers.headline,
        expertise: a.answers.expertise ?? [],
        experienceYears: a.answers.experienceYears ?? "",
        experience: a.answers.experience,
        motivation: a.answers.motivation,
        portfolioUrl: a.answers.portfolioUrl ?? undefined,
        twitter: a.answers.twitter ?? undefined,
        linkedin: a.answers.linkedin ?? undefined,
        website: a.answers.website ?? undefined,
        sampleVideoUrl: a.answers.sampleVideoUrl ?? undefined,
        // 2026-11-12: once the CV is in the private bucket, the old public link beside it is never shown.
        // cvUrl: a.answers.cvUrl ?? undefined,
        cvUrl: a.answers.cvKey ? undefined : (a.answers.cvUrl ?? undefined),
        ...teachingAnswersView(a.answers),
      },
      documents: { cv: Boolean(a.answers.cvKey), extra: Boolean(a.answers.extraDocumentKey) },
      reviewerNotes: (a.reviewerNotes ?? [])
        .map((n) => ({ byName: n.byName, note: n.note, at: new Date(n.at).toISOString() }))
        .reverse(),
      decisionNote: a.decisionNote ?? "",
      rejectionReason: a.rejectionReason ?? "",
      decidedAt: a.decidedAt ? new Date(a.decidedAt).toISOString() : null,
      history: (a.history ?? []).map((h) => ({
        status: h.status,
        at: new Date(h.at).toISOString(),
        by: h.by,
        note: h.note,
      })),
      applicantJoinedAt: applicant?.createdAt ? new Date(applicant.createdAt).toISOString() : null,
      applicantEnrollments,
      interview,
      plannedInterview: plannedInterviewOf(a),
      interviewHeld: held,
      proposedSlots: (a.proposedSlots ?? []).map((s) => ({
        at: new Date(s.at).toISOString(),
        note: s.note,
      })),
      scorecard: a.scorecard
        ? {
            expertiseDepth: a.scorecard.expertiseDepth,
            communication: a.scorecard.communication,
            productionReadiness: a.scorecard.productionReadiness,
            recommendation: a.scorecard.recommendation,
            notes: a.scorecard.notes ?? "",
            byName: a.scorecard.byName ?? "",
            at: a.scorecard.at ? new Date(a.scorecard.at).toISOString() : "",
          }
        : null,
      termsAcceptedAt: a.termsAcceptedAt ? new Date(a.termsAcceptedAt).toISOString() : null,
      demo,
    }
  } catch (error) {
    console.error("Admin get application error:", error)
    return null
  }
}

/**
 * A 5-minute signed link to an application's uploaded CV or additional PDF
 * (2026-11-12) — for an admin or the applicant themself, minted on click.
 * Only a key stored on the application, inside the applicant's own folder, is
 * ever signed. Legacy public-URL documents aren't served here: the admin page
 * keeps their old link until the migration records a key.
 */
export async function getApplicationDocumentUrl(
  applicationId: string,
  which: "cv" | "extra"
): Promise<{ success: true; data: { url: string } } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }
    if (!isObjectId(applicationId) || (which !== "cv" && which !== "extra")) {
      return { success: false, error: "Document not found" }
    }
    if (!hasPrivateResourceBucket()) return { success: false, error: "Documents aren't available right now" }

    const app = await InstructorApplication.findById(applicationId)
      .select("user answers.cvKey answers.extraDocumentKey")
      .lean()
    if (!app) return { success: false, error: "Document not found" }
    const applicantId = app.user.toString()
    // Mongo is authoritative for role (requireAdmin's rule); anyone else gets the same answer as a missing file.
    if (applicantId !== user.id && user.role !== "ADMIN") return { success: false, error: "Document not found" }

    const key = which === "cv" ? app.answers?.cvKey : app.answers?.extraDocumentKey
    if (!isApplicantDocumentKey(key, applicantId)) return { success: false, error: "Document not found" }

    const url = await generatePresignedDownloadUrl(key, { expiresIn: 300, bucket: R2_RESOURCE_BUCKET })
    return { success: true, data: { url } }
  } catch (error) {
    console.error("Get application document URL error:", error)
    return { success: false, error: "Couldn't open the document — try again" }
  }
}

type InterviewHost = {
  id: string
  name: string
  avatarUrl?: string | null
}

/**
 * Shared interview-scheduling core — used by the admin's direct "Schedule
 * interview" AND by the applicant picking one of the proposed slots.
 *
 * Creates (or reschedules) a Meeting with status "scheduled" + a real waiting
 * room and the RTK room minted up front — the host's join via the standard
 * `?join=` deep link flips it live. The applicant is invited via invites[],
 * notified in-app, and emailed the join link with an .ics calendar attachment.
 *
 * `kind: "demo"` runs the same machinery for a teaching demonstration: its own
 * room (`app.demo.meetingId`), and the only application write is `app.demo` —
 * the status never moves. Every write follows the RealtimeKit calls, so a
 * failed room leaves the application untouched.
 */
async function scheduleInterviewCore(
  app: HydratedDocument<import("@/lib/db/models").IInstructorApplication>,
  host: InterviewHost,
  scheduledAt: Date,
  byName: string,
  kind: "interview" | "demo" = "interview"
) {
  const isDemo = kind === "demo"
  const applicant = app.user as unknown as {
    _id: Types.ObjectId
    firstName?: string
    lastName?: string
    email?: string
    avatarUrl?: string | null
  }
  const applicantName = `${applicant.firstName ?? ""} ${applicant.lastName ?? ""}`.trim() || "Applicant"

  // Reschedule path: reuse the existing meeting if it hasn't ended.
  const existingMeetingId = isDemo ? app.demo?.meetingId : app.interviewMeetingId
  let meetingDoc = existingMeetingId
    ? await Meeting.findOne({ _id: existingMeetingId, status: { $ne: "ended" } })
    : null
  let rescheduled = false

  if (meetingDoc) {
    meetingDoc.scheduledAt = scheduledAt
    // A moved interview needs fresh reminders; saving the same time again keeps the ones already sent.
    if (meetingDoc.scheduledAt?.getTime() !== scheduledAt.getTime()) {
      meetingDoc.scheduledAt = scheduledAt
      meetingDoc.reminders = { h24SentAt: null, h1SentAt: null }
    }
    await meetingDoc.save()
    rescheduled = true
  } else {
    // Mint the RTK room + host token up front, mirroring createMeeting.
    const rtkMeetingId = await createRTKMeeting(
      isDemo ? `Demonstration: ${applicantName}` : `Interview: ${applicantName}`
    )
    const hostParticipant = await addParticipant(rtkMeetingId, {
      name: host.name,
      customParticipantId: host.id,
      presetName: "group_call_host",
    })

    meetingDoc = await Meeting.create({
      title: isDemo ? `Teaching demonstration — ${applicantName}` : `Instructor Interview — ${applicantName}`,
      description: isDemo
        ? `Teaching demonstration for a ${BRAND.name} instructor application.`
        : `Interview call for a ${BRAND.name} instructor application.`,
      hostId: new Types.ObjectId(host.id),
      status: "scheduled",
      scheduledAt,
      meetingId: rtkMeetingId,
      hostToken: hostParticipant.authToken,
      applicationId: app._id,
      participants: [
        {
          userId: new Types.ObjectId(host.id),
          role: "host",
          status: "admitted",
          joinedAt: new Date(),
        },
      ],
      invites: [
        {
          userId: applicant._id,
          email: applicant.email ?? "",
          status: "sent",
          sentAt: new Date(),
        } as IMeetingInvite,
      ],
      settings: {
        allowScreenShare: true,
        muteOnEntry: false,
        requireApproval: true,
        guestAccess: false, // real waiting room — the host admits the applicant
        maxParticipants: 10,
      },
    })
  }

  // Application state: interview_scheduled + pointer + history; proposed slots
  // are consumed by the pick (or superseded by a direct schedule).
  // 2026-11-12: Lagos time, labelled (the server's UTC read an hour early).
  // const when = scheduledAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
  const when = lagosWhen(scheduledAt)
  if (isDemo) {
    app.demo = {
      requested: true,
      meetingId: meetingDoc._id,
      scheduledAt,
      outcome: null,
      note: "",
      decidedAt: null,
    }
  } else {
    app.interviewMeetingId = meetingDoc._id
    // An online interview replaces any office booking.
    app.interviewMode = "online"
    app.interviewLocation = undefined
    app.interviewAt = null
    app.proposedSlots = []
    if (app.status !== "interview_scheduled") {
      app.status = "interview_scheduled"
    }
  }
  app.history.push({
    status: "interview_scheduled",
    at: new Date(),
    by: byName,
    note: isDemo
      ? `Teaching demonstration ${rescheduled ? "rescheduled" : "scheduled"} for ${when}`
      : `${rescheduled ? "Rescheduled" : "Scheduled"} for ${when}`,
  })
  await app.save()
  await User.findByIdAndUpdate(applicant._id, { $set: { instructorStatus: "interview" } })

  const joinPath = `/dashboard/meetings?join=${meetingDoc._id.toString()}`

  // Fire-and-forget: bell + email (with calendar attachment) to the applicant.
  void notifyUser(applicant._id.toString(), {
    type: "meeting",
    title: isDemo
      ? rescheduled
        ? "Your teaching demonstration was rescheduled"
        : "Teaching demonstration scheduled"
      : rescheduled
        ? "Your interview was rescheduled"
        : "Interview scheduled",
    // 2026-11-12: Lagos time, labelled.
    // body: `${scheduledAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} — with ${host.name}`,
    body: `${when} — with ${host.name}`,
    href: "/dashboard/become-instructor",
  })
  if (applicant.email) {
    const ics = buildInterviewIcs({
      uid: meetingDoc._id.toString(),
      title: isDemo ? `${BRAND.name} — Teaching Demonstration` : `${BRAND.name} — Instructor Interview`,
      description: isDemo
        ? `Teaching demonstration with ${host.name} for your instructor application.`
        : `Interview with ${host.name} about your instructor application.`,
      startsAt: scheduledAt,
      durationMinutes: 30,
      url: `${APP_URL}${joinPath}`,
      organizerName: host.name,
    })
    const sendInvite = isDemo ? sendTeachingDemoInviteEmail : sendInterviewInviteEmail
    void sendInvite(
      applicant.email,
      {
        applicantName: applicant.firstName || "there",
        applicantAvatarUrl: applicant.avatarUrl ?? undefined,
        hostName: host.name,
        hostAvatarUrl: host.avatarUrl ?? undefined,
        scheduledAt: scheduledAt.toISOString(),
        joinUrl: `${APP_URL}${joinPath}`,
      },
      ics
    )
  }

  return { meetingId: meetingDoc._id.toString(), joinPath, rescheduled }
}

/**
 * Books (or moves) an in-person staff tutor interview at the office (owner,
 * 2026-11-05: "tutors … can come to the office for interview"). No room is
 * minted: the time and the address live on the application. An online room
 * booked earlier is closed, so the applicant isn't left two interviews.
 */
async function scheduleOfficeInterview(
  app: HydratedDocument<import("@/lib/db/models").IInstructorApplication>,
  host: InterviewHost,
  scheduledAt: Date,
  byName: string,
  location: string
) {
  const applicant = app.user as unknown as {
    _id: Types.ObjectId
    firstName?: string
    email?: string
    avatarUrl?: string | null
  }
  const rescheduled = app.interviewMode === "office" && !!app.interviewAt
  const replacedRoom = app.interviewMeetingId

  app.interviewMode = "office"
  app.interviewLocation = location
  app.interviewAt = scheduledAt
  app.interviewMeetingId = null
  app.proposedSlots = []
  if (app.status !== "interview_scheduled") app.status = "interview_scheduled"
  // 2026-11-12: Lagos time, labelled — the applicant comes to the office by this notice.
  // const when = scheduledAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
  const when = lagosWhen(scheduledAt)
  app.history.push({
    status: "interview_scheduled",
    at: new Date(),
    by: byName,
    note: `${rescheduled ? "Office interview moved to" : "Office interview scheduled for"} ${when} at ${location}`,
  })
  await app.save()
  if (replacedRoom) {
    // Closed the way endMeeting closes a room: its people leave, attendance closes, the video room shuts.
    // A room that is live is refused before this point (liveOnlineRoomOf).
    const oldRoom = await Meeting.findOne({ _id: replacedRoom, status: { $ne: "ended" } }).select("meetingId").lean()
    if (oldRoom) {
      const endedAt = new Date()
      // Only a room still waiting to start is ended. One that went live since the check is left alone.
      const closed = await Meeting.updateOne(
        { _id: oldRoom._id, status: { $in: ["scheduled", "waiting"] } },
        { $set: { status: "ended", endedAt, "participants.$[p].status": "left", "participants.$[p].leftAt": endedAt } },
        { arrayFilters: [{ "p.status": "admitted" }] }
      )
      if (closed.matchedCount === 1) {
        await closeAllAttendance(oldRoom._id.toString(), endedAt)
        if (oldRoom.meetingId) {
          closeRoom(oldRoom.meetingId).catch((err) => console.error("[Interview] closing the old room failed:", err))
        }
      }
    }
  }
  await User.findByIdAndUpdate(applicant._id, { $set: { instructorStatus: "interview" } })

  const statusUrl = `${APP_URL}/dashboard/become-instructor`
  void notifyUser(applicant._id.toString(), {
    type: "application",
    title: rescheduled ? "Your office interview was moved" : "Interview at our office",
    body: `${when} with ${host.name} — ${location}`,
    href: "/dashboard/become-instructor",
  })
  if (applicant.email) {
    const ics = buildInterviewIcs({
      uid: `${app._id.toString()}-office`,
      title: `${BRAND.name} — Staff Tutor Interview`,
      description: `In-person interview with ${host.name} about your staff tutor application.`,
      startsAt: scheduledAt,
      durationMinutes: 45,
      url: statusUrl,
      organizerName: host.name,
      location,
    })
    void sendOfficeInterviewInviteEmail(
      applicant.email,
      {
        applicantName: applicant.firstName || "there",
        applicantAvatarUrl: applicant.avatarUrl ?? undefined,
        hostName: host.name,
        hostAvatarUrl: host.avatarUrl ?? undefined,
        scheduledAt: scheduledAt.toISOString(),
        location,
        statusUrl,
      },
      ics
    )
  }

  return { meetingId: null, joinPath: null, rescheduled }
}

/** The online room a move to the office would close; refused while it is live. */
const LIVE_ROOM_MOVE_MESSAGE =
  "The video interview is live right now, so it can't be moved to the office. End it first, then try again."

async function onlineRoomIsLive(app: HydratedDocument<import("@/lib/db/models").IInstructorApplication>): Promise<boolean> {
  return !!app.interviewMeetingId && !!(await Meeting.exists({ _id: app.interviewMeetingId, status: "active" }))
}

/** Books the interview the chosen way: an online room, or a time and address at the office. */
function bookInterview(
  app: HydratedDocument<import("@/lib/db/models").IInstructorApplication>,
  host: InterviewHost,
  scheduledAt: Date,
  byName: string,
  place: InterviewPlace
) {
  return place.mode === "office"
    ? scheduleOfficeInterview(app, host, scheduledAt, byName, place.location)
    : scheduleInterviewCore(app, host, scheduledAt, byName)
}

/** Admin schedules (or reschedules) the interview directly at a specific time, online or at the office. */
export async function adminScheduleInterview(
  applicationId: string,
  scheduledAtISO: string,
  placeInput: InterviewPlaceInput = { mode: "online" }
) {
  try {
    await connectDB()
    const admin = await requireAdmin()

    const place = InterviewPlace.safeParse(placeInput)
    if (!place.success) {
      return { success: false, error: place.error.issues[0]?.message ?? "Choose how the interview is held" }
    }

    const scheduledAt = new Date(scheduledAtISO)
    if (isNaN(scheduledAt.getTime())) return { success: false, error: "Invalid date" }
    if (scheduledAt.getTime() < Date.now() - 60_000) {
      return { success: false, error: "Interview time must be in the future" }
    }
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }

    const app = await InstructorApplication.findById(applicationId).populate(
      "user",
      "firstName lastName email avatarUrl"
    )
    if (!app) return { success: false, error: "Application not found" }
    if (!ACTIVE_APPLICATION_STATUSES.includes(app.status)) {
      return { success: false, error: `Application is already ${app.status}` }
    }

    if (place.data.mode === "office" && (await onlineRoomIsLive(app))) {
      return { success: false, error: LIVE_ROOM_MOVE_MESSAGE }
    }

    const adminName = adminLabel(admin)
    const result = await bookInterview(
      app,
      { id: admin.id, name: adminName, avatarUrl: admin.avatarUrl },
      scheduledAt,
      adminName,
      place.data
    )

    revalidatePath(`/admin/applications/${applicationId}`)
    revalidatePath("/admin/applications")
    return { success: true, ...result }
  } catch (error) {
    console.error("Schedule interview error:", error)
    // return { success: false, error: "Failed to schedule interview" } — 2026-11-12: say what to do
    return {
      success: false,
      error: "Couldn't book the interview. For an online interview the video room couldn't be created: try again, or book it at the office.",
    }
  }
}

const ObjectIdSchema = z.string().regex(/^[a-f0-9]{24}$/, "Application not found")

/**
 * Admin requests (or reschedules) a teaching demonstration — a second room run
 * through the interview machinery. Allowed only while the interview is
 * scheduled; refused once an outcome is recorded. A RealtimeKit failure writes
 * nothing, so `demo` stays null and approval is never blocked.
 */
export async function adminRequestTeachingDemo(
  applicationId: string,
  scheduledAtISO: string
): Promise<
  | { success: true; data: { meetingId: string; joinPath: string; rescheduled: boolean } }
  | { success: false; error: string }
> {
  try {
    await connectDB()
    const admin = await requireAdmin()

    const id = ObjectIdSchema.safeParse(applicationId)
    if (!id.success) return { success: false, error: "Application not found" }
    const when = z.iso.datetime().safeParse(scheduledAtISO)
    if (!when.success) return { success: false, error: "Invalid date" }
    const scheduledAt = new Date(when.data)
    if (scheduledAt.getTime() < Date.now() - 60_000) {
      return { success: false, error: "Demonstration time must be in the future" }
    }

    const app = await InstructorApplication.findById(id.data).populate(
      "user",
      "firstName lastName email avatarUrl"
    )
    if (!app) return { success: false, error: "Application not found" }
    if (app.status !== "interview_scheduled") {
      return { success: false, error: "Schedule the interview before a teaching demonstration" }
    }
    if (app.demo?.outcome) {
      return { success: false, error: "This teaching demonstration already has an outcome" }
    }

    const adminName = adminLabel(admin)
    let result: Awaited<ReturnType<typeof scheduleInterviewCore>>
    try {
      result = await scheduleInterviewCore(
        app,
        { id: admin.id, name: adminName, avatarUrl: admin.avatarUrl },
        scheduledAt,
        adminName,
        "demo"
      )
    } catch (error) {
      console.error("Teaching demonstration room error:", error)
      return { success: false, error: "Couldn't open a room for the teaching demonstration — try again" }
    }

    revalidatePath(`/admin/applications/${id.data}`)
    revalidatePath("/admin/applications")
    return { success: true, data: result }
  } catch (error) {
    console.error("Request teaching demonstration error:", error)
    return { success: false, error: "Failed to request the teaching demonstration" }
  }
}

/** Record (or overwrite) the teaching demonstration's outcome. */
export async function adminRecordDemoOutcome(
  applicationId: string,
  outcome: DemoOutcome,
  note: string
): Promise<{ success: true; data: null } | { success: false; error: string }> {
  try {
    await connectDB()
    const admin = await requireAdmin()

    const parsed = z
      .object({
        applicationId: ObjectIdSchema,
        outcome: z.enum(["passed", "not_passed"]),
        note: z.string().trim().max(2000, "Keep the note under 2,000 characters"),
      })
      .safeParse({ applicationId, outcome, note })
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid input" }
    }

    const app = await InstructorApplication.findById(parsed.data.applicationId)
    if (!app) return { success: false, error: "Application not found" }
    if (!ACTIVE_APPLICATION_STATUSES.includes(app.status)) {
      return { success: false, error: `Application is already ${app.status}` }
    }
    if (!app.demo?.requested) {
      return { success: false, error: "No teaching demonstration was requested" }
    }

    const now = new Date()
    app.demo.outcome = parsed.data.outcome
    app.demo.note = parsed.data.note
    app.demo.decidedAt = now
    app.history.push({
      status: app.status,
      at: now,
      by: adminLabel(admin),
      note:
        `Teaching demonstration: ${parsed.data.outcome === "passed" ? "passed" : "not passed"}` +
        (parsed.data.note ? ` — ${parsed.data.note}` : ""),
    })
    await app.save()

    revalidatePath(`/admin/applications/${parsed.data.applicationId}`)
    revalidatePath("/admin/applications")
    return { success: true, data: null }
  } catch (error) {
    console.error("Record demonstration outcome error:", error)
    return { success: false, error: "Failed to record the outcome" }
  }
}

/**
 * Admin proposes 2–3 interview slots; the applicant picks one from their
 * status page. Proposing implies review has started.
 */
export async function adminProposeSlots(
  applicationId: string,
  slots: { at: string; note?: string }[],
  placeInput: InterviewPlaceInput = { mode: "online" }
) {
  try {
    await connectDB()
    const admin = await requireAdmin()

    const place = InterviewPlace.safeParse(placeInput)
    if (!place.success) {
      return { success: false, error: place.error.issues[0]?.message ?? "Choose how the interview is held" }
    }

    // 2026-11-12: a slot note is capped, and the same time offered twice is one slot.
    // const parsed = (slots ?? [])
    //   .map((s) => ({ at: new Date(s.at), note: s.note?.trim() || undefined }))
    //   .filter((s) => !isNaN(s.at.getTime()) && s.at.getTime() > Date.now())
    const parsed = (slots ?? [])
      .map((s) => ({ at: new Date(s.at), note: s.note?.trim().slice(0, 200) || undefined }))
      .filter((s) => !isNaN(s.at.getTime()) && s.at.getTime() > Date.now())
      .filter((s, i, all) => all.findIndex((o) => o.at.getTime() === s.at.getTime()) === i)
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .slice(0, 3)
    if (parsed.length === 0) {
      return { success: false, error: "Propose at least one future time slot" }
    }
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }

    const app = await InstructorApplication.findById(applicationId).populate(
      "user",
      "firstName lastName email avatarUrl"
    )
    if (!app) return { success: false, error: "Application not found" }
    if (!ACTIVE_APPLICATION_STATUSES.includes(app.status)) {
      return { success: false, error: `Application is already ${app.status}` }
    }

    const adminName = adminLabel(admin)
    app.proposedSlots = parsed as typeof app.proposedSlots
    app.slotsProposedBy = admin.id as unknown as typeof app.slotsProposedBy
    app.slotsProposedAt = new Date()
    // The pick books the interview the way the reviewer chose here. Kept apart
    // from the interview* fields, which describe what is booked now.
    app.slotsMode = place.data.mode
    app.slotsLocation = place.data.mode === "office" ? place.data.location : undefined
    if (app.status === "submitted") app.status = "under_review"
    app.history.push({
      status: app.status,
      at: new Date(),
      by: adminName,
      note: `Proposed ${parsed.length} ${place.data.mode === "office" ? "office" : "online"} interview slot${parsed.length === 1 ? "" : "s"}`,
    })
    await app.save()

    const applicant = app.user as unknown as {
      _id: Types.ObjectId
      firstName?: string
      email?: string
      avatarUrl?: string | null
    }

    void notifyUser(applicant._id.toString(), {
      type: "application",
      title: "Pick your interview time",
      body: `${adminName} proposed ${parsed.length} time slot${parsed.length === 1 ? "" : "s"} — choose what works for you.`,
      href: "/dashboard/become-instructor",
    })
    if (applicant.email) {
      void sendSlotsProposedEmail(applicant.email, {
        applicantName: applicant.firstName || "there",
        applicantAvatarUrl: applicant.avatarUrl ?? undefined,
        hostName: adminName,
        slots: parsed.map((s) => s.at.toISOString()),
        pickUrl: `${APP_URL}/dashboard/become-instructor`,
      })
    }

    revalidatePath(`/admin/applications/${applicationId}`)
    revalidatePath("/admin/applications")
    return { success: true }
  } catch (error) {
    console.error("Propose slots error:", error)
    return { success: false, error: "Failed to propose slots" }
  }
}

/** Applicant picks one of the proposed slots — schedules the interview for real. */
export async function pickInterviewSlot(applicationId: string, slotAtISO: string) {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "Not authenticated" }
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }

    const app = await InstructorApplication.findOne({
      _id: applicationId,
      user: user.id,
    }).populate("user", "firstName lastName email avatarUrl")
    if (!app) return { success: false, error: "Application not found" }
    if (!ACTIVE_APPLICATION_STATUSES.includes(app.status)) {
      return { success: false, error: `Application is already ${app.status}` }
    }

    const picked = (app.proposedSlots ?? []).find(
      (s) => new Date(s.at).getTime() === new Date(slotAtISO).getTime()
    )
    if (!picked) return { success: false, error: "That slot is no longer available" }
    if (new Date(picked.at).getTime() < Date.now()) {
      return { success: false, error: "That slot has passed — ask for new times" }
    }

    // Host = the admin who proposed the slots (fallback: any admin).
    // 2026-11-12: the proposer hosts only while still an admin: their admin access may have
    // been removed since, and a non-admin would then host the interview room.
    // let host = app.slotsProposedBy
    //   ? await User.findById(app.slotsProposedBy).select("firstName lastName avatarUrl").lean()
    //   : null
    let host = app.slotsProposedBy
      ? await User.findOne({ _id: app.slotsProposedBy, role: "ADMIN" }).select("firstName lastName avatarUrl").lean()
      : null
    if (!host) {
      host = await User.findOne({ role: "ADMIN" }).select("firstName lastName avatarUrl").lean()
    }
    if (!host) return { success: false, error: "No reviewer available — contact support" }

    const hostName = `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() || "WorldStreet Team"
    const applicantName = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "The applicant"
    // Booked the way the reviewer proposed: at the office when they gave an address, else online.
    const planned = plannedInterviewOf(app)
    const place: InterviewPlace =
      planned.mode === "office" && planned.location ? { mode: "office", location: planned.location } : { mode: "online" }
    if (place.mode === "office" && (await onlineRoomIsLive(app))) {
      return { success: false, error: LIVE_ROOM_MOVE_MESSAGE }
    }
    const result = await bookInterview(
      app,
      { id: host._id.toString(), name: hostName, avatarUrl: host.avatarUrl ?? null },
      new Date(picked.at),
      applicantName,
      place
    )

    // Tell the reviewer which slot won.
    void notifyUser(host._id.toString(), {
      type: "meeting",
      title: "Interview slot confirmed",
      // 2026-11-12: Lagos time, labelled.
      // body: `${applicantName} picked ${new Date(picked.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`,
      body: `${applicantName} picked ${lagosWhen(new Date(picked.at))}`,
      href: `/admin/applications/${app._id.toString()}`,
    })

    revalidatePath("/dashboard/become-instructor")
    return { success: true, ...result }
  } catch (error) {
    console.error("Pick slot error:", error)
    return { success: false, error: "Failed to confirm the slot" }
  }
}

export async function adminStartApplicationReview(applicationId: string) {
  try {
    await connectDB()
    const admin = await requireAdmin()
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }

    const app = await InstructorApplication.findById(applicationId)
    if (!app) return { success: false, error: "Application not found" }
    if (app.status !== "submitted") {
      return { success: false, error: `Can't start review from status "${app.status}"` }
    }

    // Claimed on the status read above: a double click must not log the review twice or email the applicant twice.
    const started = await InstructorApplication.updateOne(
      { _id: app._id, status: "submitted" },
      {
        $set: { status: "under_review" },
        $push: { history: { status: "under_review", at: new Date(), by: adminLabel(admin) } },
      }
    )
    if (started.matchedCount === 0) {
      return { success: false, error: "This application changed in the meantime. Reload and try again." }
    }

    await notifyUser(app.user.toString(), {
      type: "application",
      title: "Your application is under review",
      body: "An admin is reviewing your instructor application.",
      href: "/dashboard/become-instructor",
    })
    void (async () => {
      const applicant = await User.findById(app.user).select("email firstName avatarUrl").lean()
      if (applicant?.email && !applicant.email.endsWith("@users.noemail")) {
        await sendUnderReviewEmail(applicant.email, {
          applicantName: applicant.firstName || "there",
          applicantAvatarUrl: applicant.avatarUrl ?? undefined,
          statusUrl: `${APP_URL}/dashboard/become-instructor`,
        })
      }
    })()

    revalidatePath(`/admin/applications/${applicationId}`)
    revalidatePath("/admin/applications")
    return { success: true }
  } catch (error) {
    console.error("Start review error:", error)
    return { success: false, error: "Failed to start review" }
  }
}

export async function adminAddApplicationNote(applicationId: string, note: string) {
  try {
    await connectDB()
    const admin = await requireAdmin()

    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }
    // 2026-11-12: a non-string note threw; a note is capped like the decision note.
    // const trimmed = note.trim()
    const trimmed = typeof note === "string" ? note.trim() : ""
    if (!trimmed) return { success: false, error: "Note can't be empty" }
    if (trimmed.length > NOTE_MAX) return { success: false, error: "Keep the note under 2,000 characters" }

    const app = await InstructorApplication.findByIdAndUpdate(
      applicationId,
      {
        $push: {
          reviewerNotes: {
            by: admin.id,
            byName: adminLabel(admin),
            note: trimmed,
            at: new Date(),
          },
        },
      },
      { new: true }
    )
    if (!app) return { success: false, error: "Application not found" }

    revalidatePath(`/admin/applications/${applicationId}`)
    return { success: true }
  } catch (error) {
    console.error("Add note error:", error)
    return { success: false, error: "Failed to add note" }
  }
}

/**
 * Decide an application. Approval is the promotion path: role=INSTRUCTOR,
 * instructorStatus=approved, instructorProfile seeded from the answers, and
 * the role mirrored to Clerk publicMetadata.
 */
export async function adminDecideApplication(
  applicationId: string,
  decision: "approved" | "rejected",
  note?: string,
  rejectionReason?: RejectionReason
) {
  try {
    await connectDB()
    const admin = await requireAdmin()
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }
    // 2026-11-12: a server action takes any argument; only these two may be written as the status.
    if (decision !== "approved" && decision !== "rejected") return { success: false, error: "Choose approve or reject" }
    if (rejectionReason !== undefined && !REJECTION_REASONS.includes(rejectionReason)) {
      return { success: false, error: "Choose a reason" }
    }
    if (typeof note === "string" && note.trim().length > NOTE_MAX) {
      return { success: false, error: "Keep the note under 2,000 characters" }
    }

    const app = await InstructorApplication.findById(applicationId)
    if (!app) return { success: false, error: "Application not found" }
    if (!ACTIVE_APPLICATION_STATUSES.includes(app.status)) {
      return { success: false, error: `Application is already ${app.status}` }
    }
    const fromStatus = app.status

    // Staff tutors are hired through an interview (owner, 2026-11-05): no
    // approval before one is booked and its time has come. Rejection may
    // happen at any stage.
    if (decision === "approved" && (app.status !== "interview_scheduled" || !(await interviewHeld(app)))) {
      return {
        success: false,
        error:
          app.status === "interview_scheduled"
            ? "Approve after the interview has taken place"
            : "Interview the applicant (at the office or online) before approving",
      }
    }
    if (decision === "approved" && app.demo?.requested && !app.demo.outcome) {
      return { success: false, error: "Record the teaching demonstration's outcome before approving" }
    }

    const user = await User.findById(app.user)
    // 2026-11-12: an applicant who deleted their account can still be rejected, so the
    // application leaves the queue; only approval needs the account.
    // if (!user) return { success: false, error: "Applicant no longer exists" }
    if (!user && decision === "approved") return { success: false, error: "Applicant no longer exists" }

    const decisionNote = typeof note === "string" ? note.trim() : ""
    const adminName = adminLabel(admin)

    app.status = decision
    app.decidedBy = admin.id as unknown as typeof app.decidedBy
    app.decidedAt = new Date()
    app.decisionNote = decisionNote
    if (decision === "rejected" && rejectionReason) {
      app.rejectionReason = rejectionReason
    }
    app.history.push({ status: decision, at: new Date(), by: adminName, note: decisionNote })
    // 2026-11-12: claimed on the status read above, so two admins deciding at once can't both
    // land (an approve and a reject together left the application "rejected" with its applicant
    // promoted, and a double approve sent every email twice). Only the claim's winner goes on.
    // await app.save()
    const claimed = await InstructorApplication.updateOne(
      { _id: app._id, status: fromStatus },
      {
        $set: {
          status: decision,
          decidedBy: admin.id,
          decidedAt: app.decidedAt,
          decisionNote,
          ...(decision === "rejected" && rejectionReason ? { rejectionReason } : {}),
        },
        $push: { history: { status: decision, at: app.decidedAt, by: adminName, note: decisionNote } },
      }
    )
    if (claimed.matchedCount === 0) {
      return { success: false, error: "This application changed in the meantime. Reload and try again." }
    }

    if (!user) {
      revalidatePath(`/admin/applications/${applicationId}`)
      revalidatePath("/admin/applications")
      return { success: true }
    }

    // Targeted $set updates — never doc.save(): legacy user rows that fail
    // full-document validation (e.g. seed accounts without authUserId) must
    // not abort the promotion/notification half of a decision.
    if (decision === "approved") {
      const newRole = user.role === "USER" ? "INSTRUCTOR" : user.role
      // Spec §10 "Professional experience" starts as the application's answer
      // but never replaces one already on the profile. This $set rewrites the
      // whole instructorProfile, so the Phase 5 fields, the handbook acknowledgements
      // and the faculty credential are carried across.
      const currentExperience = user.instructorProfile?.experience ?? null
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            instructorStatus: "approved",
            instructorProfile: {
              // A re-approved faculty member keeps the headline and expertise they already set.
              headline: user.instructorProfile?.headline?.trim() ? user.instructorProfile.headline : app.answers.headline,
              specialization: user.instructorProfile?.specialization ?? null,
              experience: currentExperience?.trim() ? currentExperience : app.answers.experience?.trim() || null,
              credentials: [...(user.instructorProfile?.credentials ?? [])],
              featured: user.instructorProfile?.featured ?? false,
              expertise: user.instructorProfile?.expertise?.length ? [...user.instructorProfile.expertise] : (app.answers.expertise ?? []),
              socialLinks: {
                twitter: app.answers.twitter ?? undefined,
                linkedin: app.answers.linkedin ?? undefined,
                website: app.answers.website ?? app.answers.portfolioUrl ?? undefined,
              },
              totalStudents: user.instructorProfile?.totalStudents ?? 0,
              totalCourses: user.instructorProfile?.totalCourses ?? 0,
              totalEarnings: user.instructorProfile?.totalEarnings ?? 0,
              handbook: user.instructorProfile?.handbook ?? { teachingStandardsAt: null, curriculumGuidelinesAt: null, platformTrainingAt: null },
              credential: user.instructorProfile?.credential ?? null,
            },
          },
        }
      )
      // Only a USER is promoted, and only if they are still a USER now: a role a
      // super admin granted since the read above (ADMIN) is never overwritten.
      if (newRole !== user.role) {
        const promoted = await User.updateOne({ _id: user._id, role: "USER" }, { $set: { role: newRole } })
        if (promoted.modifiedCount > 0 && user.authUserId) await syncRoleToClerk(user.authUserId, newRole)
      }
    } else {
      await User.updateOne({ _id: user._id }, { $set: { instructorStatus: "rejected" } })
    }

    // Fire-and-forget notifications + email.
    void notifyUser(user._id.toString(), {
      type: "application",
      title: decision === "approved" ? "Welcome to the Academy's teaching staff" : "Application update",
      body:
        decision === "approved"
          ? "Your staff tutor application was approved. Your instructor portal is ready; we'll assign you to a program."
          : decisionNote || "Your staff tutor application wasn't approved this time.",
      href: decision === "approved" ? "/instructor" : "/dashboard/become-instructor",
    })
    void sendApplicationDecisionEmail(user.email, {
      applicantName: user.firstName || "there",
      applicantAvatarUrl: user.avatarUrl ?? undefined,
      statusUrl:
        decision === "approved"
          ? `${APP_URL}/instructor`
          : `${APP_URL}/dashboard/become-instructor`,
      decision,
      decisionNote: decisionNote || undefined,
    })

    revalidatePath(`/admin/applications/${applicationId}`)
    revalidatePath("/admin/applications")
    revalidatePath("/admin/users")
    return { success: true }
  } catch (error) {
    console.error("Decide application error:", error)
    return { success: false, error: "Failed to record decision" }
  }
}

/* ═══════════════════ admin ops: assignment, scorecard, export ═══════════════════ */

/** Assign the application to an admin (self-assign from the UI) or clear it. */
export async function adminAssignApplication(applicationId: string, assign: boolean) {
  try {
    await connectDB()
    const admin = await requireAdmin()
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }

    const app = await InstructorApplication.findById(applicationId)
    if (!app) return { success: false, error: "Application not found" }

    const adminName = adminLabel(admin)
    if (assign) {
      app.assignedTo = admin.id as unknown as typeof app.assignedTo
      app.assignedToName = adminName
    } else {
      app.assignedTo = null
      app.assignedToName = ""
    }
    await app.save()

    revalidatePath(`/admin/applications/${applicationId}`)
    revalidatePath("/admin/applications")
    return { success: true, assignedToName: app.assignedToName }
  } catch (error) {
    console.error("Assign application error:", error)
    return { success: false, error: "Failed to update assignment" }
  }
}

/** Save (overwrite) the structured interview scorecard. */
export async function adminSaveScorecard(
  applicationId: string,
  input: {
    expertiseDepth: number
    communication: number
    productionReadiness: number
    recommendation: "approve" | "reject" | "unsure"
    notes?: string
  }
) {
  try {
    await connectDB()
    const admin = await requireAdmin()
    if (!isObjectId(applicationId)) return { success: false, error: "Application not found" }
    // 2026-11-12: validated first — findByIdAndUpdate skips the schema's checks.
    const checked = ScorecardInput.safeParse(input)
    if (!checked.success) return { success: false, error: checked.error.issues[0]?.message ?? "Check the scorecard" }
    const valid = checked.data

    const clamp = (v: number) => Math.min(5, Math.max(1, Math.round(v)))
    // 2026-11-12: built from the validated input.
    // const scorecard: IScorecard = {
    //   expertiseDepth: clamp(input.expertiseDepth),
    //   communication: clamp(input.communication),
    //   productionReadiness: clamp(input.productionReadiness),
    //   recommendation: input.recommendation,
    //   notes: input.notes?.trim() ?? "",
    const scorecard: IScorecard = {
      expertiseDepth: clamp(valid.expertiseDepth),
      communication: clamp(valid.communication),
      productionReadiness: clamp(valid.productionReadiness),
      recommendation: valid.recommendation,
      notes: valid.notes?.trim() ?? "",
      byName: adminLabel(admin),
      at: new Date(),
    }

    const app = await InstructorApplication.findByIdAndUpdate(
      applicationId,
      { $set: { scorecard } },
      { new: true }
    )
    if (!app) return { success: false, error: "Application not found" }

    revalidatePath(`/admin/applications/${applicationId}`)
    return { success: true }
  } catch (error) {
    console.error("Save scorecard error:", error)
    return { success: false, error: "Failed to save scorecard" }
  }
}

/** CSV export of applications (most recent 1000) for offline review/reporting. */
export async function adminExportApplicationsCsv(): Promise<
  { success: true; csv: string } | { success: false; error: string }
> {
  try {
    await connectDB()
    await requireAdmin()

    const rows = await InstructorApplication.find({})
      .sort({ createdAt: -1 })
      .limit(1000)
      .populate("user", "firstName lastName email")
      .lean()

    // 2026-11-12: names and headlines are typed by applicants; a leading = + - @ (or a tab or
    // carriage return) would run as a formula in a spreadsheet, so it is prefixed with '.
    // const esc = (v: unknown) => {
    //   const s = String(v ?? "")
    //   return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    // }
    const esc = (v: unknown) => {
      const raw = String(v ?? "")
      const s = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const header = [
      "submitted_at",
      "status",
      "name",
      "email",
      "headline",
      "expertise",
      "experience_years",
      "assigned_to",
      "recommendation",
      "decided_at",
      "rejection_reason",
      // 2026-11-12: whether a CV was given (uploaded or linked) — never the link itself.
      "has_cv",
    ].join(",")

    const lines = rows.map((a) => {
      const u = a.user as unknown as { firstName?: string; lastName?: string; email?: string } | null
      return [
        esc(a.createdAt.toISOString()),
        esc(a.status),
        esc(u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : ""),
        esc(u?.email ?? ""),
        esc(a.answers?.headline ?? ""),
        esc((a.answers?.expertise ?? []).join("; ")),
        esc(a.answers?.experienceYears ?? ""),
        esc(a.assignedToName ?? ""),
        esc(a.scorecard?.recommendation ?? ""),
        esc(a.decidedAt ? new Date(a.decidedAt).toISOString() : ""),
        esc(a.rejectionReason ?? ""),
        esc(a.answers?.cvKey || a.answers?.cvUrl ? "yes" : "no"),
      ].join(",")
    })

    return { success: true, csv: [header, ...lines].join("\n") }
  } catch (error) {
    console.error("Export applications error:", error)
    return { success: false, error: "Export failed" }
  }
}
