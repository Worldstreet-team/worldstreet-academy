"use server"

import { revalidatePath } from "next/cache"
import type { Types } from "mongoose"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import { Assignment, Course, Enrollment, Submission, User, type AssignmentKind } from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth/actions"
import { notifyUser, notifyUsers } from "@/lib/notify"
import { getCourseAccess } from "@/lib/course-access"
import { entitlementsFor } from "@/lib/entitlements"
import { POINTS, awardPoints, gradePoints, pointKey } from "@/lib/points"
import { ensureCertificateTier } from "@/lib/certificate-standing"
import {
  courseTeacherIds,
  enrollmentsOutsideLimits,
  planLimitsFor,
  teachesCourse,
  teachingFilter,
  withinPlanLimits,
} from "@/lib/teaching"
import { COHORT_TIME_ZONE } from "@/lib/cohort"
import {
  generatePresignedDownloadUrl,
  generatePresignedUploadUrl,
  generateSubmissionKey,
  hasPrivateResourceBucket,
  R2_RESOURCE_BUCKET,
  submissionKeyPrefix,
} from "@/lib/r2"

/*
 * Practical assignments (spec §6, D7 v2). Instructors (course owner or admin)
 * author and grade; students whose package includes `assignments` submit text
 * and files. Files live ONLY in the private resources bucket and leave it only
 * as 5-minute signed URLs minted after an ownership or staff check.
 */

const OBJECT_ID = /^[a-f0-9]{24}$/
const MAX_SUBMISSION_FILES = 3

type Viewer = { id: string; role: string }

/**
 * Whoever teaches the course (its instructor or its assigned faculty,
 * lib/teaching.ts) or an admin — the authoring and grading gate.
 * Faculty only: a marketplace seller owns courses too, but assignments are a
 * faculty tool.
 */
async function courseStaff(user: Viewer, courseId: string) {
  if (user.role !== "INSTRUCTOR" && user.role !== "ADMIN") return null
  if (user.role === "ADMIN") return Course.findById(courseId).select("instructor title").lean()
  return teachesCourse(user, courseId, "instructor title")
}

/**
 * Enrollments whose work this viewer doesn't grade: learners on plans they
 * don't teach on these courses (lib/teaching.ts). Empty for admins, owners and
 * faculty who teach every plan.
 */
async function notMyLearners(user: Viewer, courseIds: { toString(): string }[]) {
  if (user.role === "ADMIN") return []
  return enrollmentsOutsideLimits(await planLimitsFor(user.id, courseIds))
}

/** Whether this viewer grades the submission: staff on its course, and the learner is on a plan they teach. */
async function gradesSubmission(user: Viewer, submission: { course: { toString(): string }; enrollment?: { toString(): string } | null }) {
  const course = await courseStaff(user, submission.course.toString())
  if (!course || user.role === "ADMIN" || !submission.enrollment) return course
  const limits = await planLimitsFor(user.id, [submission.course])
  if (limits.size === 0) return course
  const seat = await Enrollment.findById(submission.enrollment).select("packageKey").lean()
  return withinPlanLimits(limits, submission.course, seat?.packageKey) ? course : null
}

function fullName(person: { firstName?: string | null; lastName?: string | null } | null | undefined, fallback: string) {
  const name = `${person?.firstName ?? ""} ${person?.lastName ?? ""}`.trim()
  return name || fallback
}

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * How late a submission came in, as its tutor reads it ("2 days late"), or
 * null when it came in by the due date or there is none (owner, 2026-11-12).
 * Late work is still accepted; nothing is stored. It is worked out on every
 * read from the latest submittedAt (a resubmission replaces it) against the
 * assignment's current due date. Elapsed time between two instants, rounded
 * down, so it reads the same in Lagos, on the UTC server and in any browser,
 * and never depends on "now".
 */
function lateBy(submittedAt: Date, dueAt: Date | null | undefined): string | null {
  if (!dueAt) return null
  const ms = submittedAt.getTime() - dueAt.getTime()
  if (!(ms > 0)) return null
  if (ms < MINUTE_MS) return "under a minute late"
  const late = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} late`
  if (ms < HOUR_MS) return late(Math.floor(ms / MINUTE_MS), "minute")
  if (ms < DAY_MS) return late(Math.floor(ms / HOUR_MS), "hour")
  return late(Math.floor(ms / DAY_MS), "day")
}

/* ═══════════════════ instructor ═══════════════════ */

export type SubmissionFileView = { index: number; filename: string; sizeBytes: number }

export type InstructorSubmission = {
  id: string
  studentName: string
  submittedAt: string
  text: string
  /** Downloads go through getSubmissionFileUrl by index — storage keys never reach this view. */
  files: SubmissionFileView[]
  status: "submitted" | "graded"
  grade: number | null
  feedback: string
  /** "2 days late" when it came in after the due date (lateBy); null when on time or undated. */
  lateBy: string | null
}

export type InstructorAssignment = {
  id: string
  title: string
  instructions: string
  dueAt: string | null
  status: "draft" | "published"
  kind: AssignmentKind
  submissions: InstructorSubmission[]
}

export type CourseAssignments = {
  courseTitle: string
  /** The caller owns the course or is an admin, so its course page opens; assigned faculty go back to My Courses. */
  owned: boolean
  assignments: InstructorAssignment[]
}

export async function getCourseAssignments(courseId: string): Promise<CourseAssignments | null> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user || !OBJECT_ID.test(courseId)) return null
    const course = await courseStaff(user, courseId)
    if (!course) return null

    const assignments = await Assignment.find({ course: courseId }).sort({ createdAt: 1 }).lean()
    const submissions = await Submission.find({
      assignment: { $in: assignments.map((a) => a._id) },
      enrollment: { $nin: await notMyLearners(user, [courseId]) },
    })
      .sort({ submittedAt: 1 })
      .lean()
    const students = await User.find({ _id: { $in: submissions.map((s) => s.user) } })
      .select("firstName lastName")
      .lean()
    const namesById = new Map(students.map((s) => [s._id.toString(), fullName(s, "Student")]))
    const dueById = new Map(assignments.map((a) => [a._id.toString(), a.dueAt ?? null]))

    const byAssignment = new Map<string, InstructorSubmission[]>()
    for (const s of submissions) {
      const key = s.assignment.toString()
      const list = byAssignment.get(key) ?? []
      list.push({
        id: s._id.toString(),
        studentName: namesById.get(s.user.toString()) ?? "Student",
        submittedAt: s.submittedAt.toISOString(),
        text: s.text ?? "",
        files: (s.files ?? []).map((file, index) => ({
          index,
          filename: file.filename || `File ${index + 1}`,
          sizeBytes: file.sizeBytes ?? 0,
        })),
        status: s.status,
        grade: s.grade ?? null,
        feedback: s.feedback ?? "",
        lateBy: lateBy(s.submittedAt, dueById.get(key)),
      })
      byAssignment.set(key, list)
    }

    return {
      courseTitle: course.title,
      owned: user.role === "ADMIN" || course.instructor.toString() === user.id,
      assignments: assignments.map((a) => ({
        id: a._id.toString(),
        title: a.title,
        instructions: a.instructions ?? "",
        dueAt: a.dueAt ? a.dueAt.toISOString() : null,
        status: a.status,
        kind: a.kind ?? "assignment",
        submissions: byAssignment.get(a._id.toString()) ?? [],
      })),
    }
  } catch (error) {
    console.error("Get course assignments error:", error)
    return null
  }
}

export type FacultyAssignmentRow = {
  id: string
  title: string
  kind: AssignmentKind
  status: "draft" | "published"
  dueAt: string | null
  program: { id: string; title: string }
  submissions: number
  /** Submitted and not graded yet. */
  waiting: number
  /** Grading happens on the program's own assignments page. */
  href: string
}

/**
 * The faculty Assignments page (institutional blueprint §16): every assignment
 * and project on the programs the caller teaches — an admin too sees only
 * their own, as on My Courses. Ownership comes from the signed-in user, never
 * an argument. Waiting-to-grade rows first, then by due date (none last).
 */
export async function getMyAssignments(): Promise<
  { success: true; data: { programs: number; rows: FacultyAssignmentRow[] } } | { success: false; error: string }
> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }
    if (user.role !== "INSTRUCTOR" && user.role !== "ADMIN") return { success: false, error: "Instructors only" }

    const courses = await Course.find(teachingFilter(user)).select("title").lean()
    if (courses.length === 0) return { success: true, data: { programs: 0, rows: [] } }
    const titleOf = new Map(courses.map((c) => [c._id.toString(), c.title as string]))

    const assignments = await Assignment.find({ course: { $in: courses.map((c) => c._id) } })
      .select("course title kind status dueAt")
      .lean()
    const counts = assignments.length
      ? await Submission.aggregate<{ _id: Types.ObjectId; submissions: number; waiting: number }>([
          {
            $match: {
              assignment: { $in: assignments.map((a) => a._id) },
              enrollment: { $nin: await notMyLearners(user, courses.map((c) => c._id)) },
            },
          },
          {
            $group: {
              _id: "$assignment",
              submissions: { $sum: 1 },
              waiting: { $sum: { $cond: [{ $eq: ["$status", "submitted"] }, 1, 0] } },
            },
          },
        ])
      : []
    const countOf = new Map(counts.map((c) => [c._id.toString(), c]))

    const rows: FacultyAssignmentRow[] = assignments.map((a) => {
      const courseId = a.course.toString()
      const c = countOf.get(a._id.toString())
      return {
        id: a._id.toString(),
        title: a.title,
        kind: a.kind ?? "assignment",
        status: a.status,
        dueAt: a.dueAt ? a.dueAt.toISOString() : null,
        program: { id: courseId, title: titleOf.get(courseId) ?? "Untitled program" },
        submissions: c?.submissions ?? 0,
        waiting: c?.waiting ?? 0,
        href: `/instructor/courses/${courseId}/assignments`,
      }
    })
    const due = (r: FacultyAssignmentRow) => (r.dueAt ? Date.parse(r.dueAt) : Infinity)
    rows.sort(
      (a, b) =>
        Number(b.waiting > 0) - Number(a.waiting > 0) ||
        due(a) - due(b) ||
        a.program.title.localeCompare(b.program.title) ||
        a.title.localeCompare(b.title)
    )

    return { success: true, data: { programs: courses.length, rows } }
  } catch (error) {
    console.error("[getMyAssignments]", error)
    return { success: false, error: "Could not load your assignments" }
  }
}

const AssignmentInput = z.object({
  courseId: z.string().regex(OBJECT_ID, "Course not found"),
  assignmentId: z.string().regex(OBJECT_ID, "Assignment not found").nullable(),
  title: z.string().trim().min(3, "Give the assignment a title").max(120, "Keep the title under 120 characters"),
  instructions: z
    .string()
    .trim()
    .min(10, "Tell students what to submit")
    .max(5000, "Keep instructions under 5,000 characters"),
  dueAt: z.string().nullable(),
  published: z.boolean(),
  kind: z.enum(["assignment", "project"]),
})

/** Create (assignmentId null) or edit an assignment; `published` controls student visibility. */
export async function saveAssignment(input: {
  courseId: string
  assignmentId: string | null
  title: string
  instructions: string
  dueAt: string | null
  published: boolean
  kind: AssignmentKind
}): Promise<{ success: true; data: { assignmentId: string } } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }

    const parsed = AssignmentInput.safeParse(input)
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again" }
    }
    const course = await courseStaff(user, parsed.data.courseId)
    if (!course) return { success: false, error: "Course not found" }

    let dueAt: Date | null = null
    if (parsed.data.dueAt) {
      dueAt = new Date(parsed.data.dueAt)
      if (Number.isNaN(dueAt.getTime())) return { success: false, error: "Pick a valid due date" }
      // A new assignment due in the past is announced to students as already overdue.
      // Editing an existing one keeps whatever due date it has.
      if (!parsed.data.assignmentId && dueAt.getTime() <= Date.now()) {
        return { success: false, error: "Pick a due date in the future" }
      }
    }
    const fields = {
      title: parsed.data.title,
      instructions: parsed.data.instructions,
      dueAt,
      status: parsed.data.published ? ("published" as const) : ("draft" as const),
      kind: parsed.data.kind,
    }

    let assignmentId: string
    let wasPublished = false
    if (parsed.data.assignmentId) {
      // The version before this save: only a draft → published change is news to students.
      const previous = await Assignment.findOneAndUpdate(
        { _id: parsed.data.assignmentId, course: parsed.data.courseId },
        { $set: fields },
        { new: false }
      )
      if (!previous) return { success: false, error: "Assignment not found" }
      assignmentId = previous._id.toString()
      wasPublished = previous.status === "published"
    } else {
      const created = await Assignment.create({ course: parsed.data.courseId, instructor: course.instructor, ...fields })
      assignmentId = created._id.toString()
    }

    if (fields.status === "published" && !wasPublished) {
      void announceAssignment(parsed.data.courseId, assignmentId, parsed.data.title, dueAt)
    }

    revalidatePath(`/instructor/courses/${parsed.data.courseId}/assignments`)
    revalidatePath("/dashboard/assignments")
    return { success: true, data: { assignmentId } }
  } catch (error) {
    console.error("Save assignment error:", error)
    return { success: false, error: "Couldn't save the assignment — try again" }
  }
}

/**
 * Tell the course's students whose package includes assignments that a new one
 * is open. Completed learners still open the course and can hand it in (the
 * same statuses `getCourseAccess` lets through), so they hear about it too.
 */
async function announceAssignment(courseId: string, assignmentId: string, title: string, dueAt: Date | null) {
  try {
    const [course, enrollments] = await Promise.all([
      Course.findById(courseId).select("title packages format status").lean(),
      Enrollment.find({ course: courseId, status: { $in: ["active", "completed"] } }).select("user packageKey").lean(),
    ])
    if (!course || course.status !== "published") return
    const recipients = enrollments
      .filter((e) => entitlementsFor(course, e).assignments)
      .map((e) => e.user.toString())
    // 2026-11-12: the date a Lagos learner reads. In UTC a due time between midnight
    // and 1 am Lagos printed as the day before.
    // const due = dueAt
    //   ? ` · due ${dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`
    //   : ""
    const due = dueAt
      ? ` · due ${dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: COHORT_TIME_ZONE })}`
      : ""
    await notifyUsers(recipients, {
      type: "course",
      title: `New assignment: ${title}`.slice(0, 120),
      body: `${course.title}${due}`.slice(0, 500),
      href: `/dashboard/assignments/${assignmentId}`,
      courseId,
    })
  } catch (error) {
    console.error("Announce assignment error:", error)
  }
}

const GradeInput = z.object({
  submissionId: z.string().regex(OBJECT_ID, "Submission not found"),
  grade: z
    .number({ error: "Enter a grade from 0 to 100" })
    .int("Grades are whole numbers")
    .min(0, "Enter a grade from 0 to 100")
    .max(100, "Enter a grade from 0 to 100"),
  feedback: z.string().trim().max(5000, "Keep feedback under 5,000 characters"),
  // The version the instructor was looking at (its ISO submittedAt).
  submittedAt: z.string().min(1, "Submission not found"),
})

/**
 * Grade (or re-grade) a submission; the student is told and can no longer resubmit.
 * Only the version the instructor viewed is graded — a resubmission since then refuses.
 */
export async function gradeSubmission(input: {
  submissionId: string
  grade: number
  feedback: string
  submittedAt: string
}): Promise<{ success: true; data: { gradedAt: string } } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }

    const parsed = GradeInput.safeParse(input)
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Check the grade and try again" }
    }

    const submission = await Submission.findById(parsed.data.submissionId).select("course user assignment enrollment").lean()
    if (!submission) return { success: false, error: "Submission not found" }
    const course = await gradesSubmission(user, submission)
    if (!course) return { success: false, error: "Submission not found" }

    const viewedAt = new Date(parsed.data.submittedAt)
    if (Number.isNaN(viewedAt.getTime())) return { success: false, error: "Submission not found" }

    const gradedAt = new Date()
    const graded = await Submission.updateOne(
      { _id: submission._id, submittedAt: viewedAt },
      {
        $set: {
          status: "graded",
          grade: parsed.data.grade,
          feedback: parsed.data.feedback,
          gradedBy: user.id,
          gradedAt,
        },
      }
    )
    if (graded.matchedCount === 0) {
      return { success: false, error: "The student resubmitted — review the new version" }
    }

    // The grade's points, once per submission: a re-grade keeps the first award.
    void awardPoints({
      userId: submission.user,
      courseId: submission.course,
      kind: "assignment_graded",
      points: gradePoints(parsed.data.grade),
      key: pointKey.assignmentGraded(submission._id.toString()),
    })
    const assignment = await Assignment.findById(submission.assignment).select("title").lean()
    const assignmentId = submission.assignment.toString()
    void notifyUser(submission.user.toString(), {
      type: "course",
      title: "Assignment graded",
      body: `${assignment?.title ?? "Your assignment"} (${course.title}): ${parsed.data.grade}/100.`.slice(0, 500),
      href: `/dashboard/assignments/${assignmentId}`,
      courseId: submission.course.toString(),
    })
    // A graded project can raise the credential (D25). Not awaited, so the
    // grade's response never waits on it; the tier write never throws.
    void ensureCertificateTier(submission.enrollment)

    revalidatePath(`/instructor/courses/${submission.course.toString()}/assignments`)
    revalidatePath(`/dashboard/assignments/${assignmentId}`)
    return { success: true, data: { gradedAt: gradedAt.toISOString() } }
  } catch (error) {
    console.error("Grade submission error:", error)
    return { success: false, error: "Couldn't save the grade — try again" }
  }
}

const FileInput = z.object({
  submissionId: z.string().regex(OBJECT_ID, "File not found"),
  fileIndex: z.number().int().min(0, "File not found").max(MAX_SUBMISSION_FILES - 1, "File not found"),
})

/**
 * A 5-minute signed download for one submission file — for the student who
 * submitted it, the course instructor, or an admin. Never a public URL.
 */
export async function getSubmissionFileUrl(
  submissionId: string,
  fileIndex: number
): Promise<{ success: true; data: { url: string } } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }

    const parsed = FileInput.safeParse({ submissionId, fileIndex })
    if (!parsed.success) return { success: false, error: "File not found" }
    if (!hasPrivateResourceBucket()) return { success: false, error: "File storage isn't available right now" }

    const submission = await Submission.findById(parsed.data.submissionId).select("user course files enrollment").lean()
    if (!submission) return { success: false, error: "File not found" }
    const isOwner = submission.user.toString() === user.id
    if (!isOwner && !(await gradesSubmission(user, submission))) {
      return { success: false, error: "File not found" }
    }
    const file = (submission.files ?? [])[parsed.data.fileIndex]
    if (!file) return { success: false, error: "File not found" }

    const url = await generatePresignedDownloadUrl(file.key, {
      expiresIn: 300,
      downloadFilename: file.filename || "submission",
      bucket: R2_RESOURCE_BUCKET,
    })
    return { success: true, data: { url } }
  } catch (error) {
    console.error("Get submission file URL error:", error)
    return { success: false, error: "Couldn't prepare the download — try again" }
  }
}

/* ═══════════════════ student ═══════════════════ */

const MAX_SUBMISSION_BYTES = 25 * 1024 * 1024
const SUBMISSION_MIME = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/csv",
  "text/plain",
  "application/zip",
  // Windows browsers label a .zip this way (PRODUCT_MIME in lib/course-format.ts takes it too).
  "application/x-zip-compressed",
  "image/png",
  "image/jpeg",
])
const MIME_ERROR = "Upload a PDF, Word, Excel, PowerPoint, CSV, text, PNG, JPEG or zip file"

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000
}

export type StudentSubmissionFile = SubmissionFileView & { key: string; mimeType: string }

export type StudentAssignment = {
  id: string
  courseId: string
  courseTitle: string
  title: string
  instructions: string
  dueAt: string | null
  kind: AssignmentKind
  submission: {
    id: string
    text: string
    /** The student's own files — keys included so a resubmission can keep them (submitAssignment re-checks the prefix). */
    files: StudentSubmissionFile[]
    submittedAt: string
    status: "submitted" | "graded"
    grade: number | null
    feedback: string
    /** Came in after the due date (lateBy). The learner is told neutrally, without how late. */
    late: boolean
  } | null
}

/** A published assignment on a course where the student's access-granting package includes assignments. */
async function studentAssignmentGate(userId: string, assignmentId: string) {
  const assignment = await Assignment.findOne({ _id: assignmentId, status: "published" }).lean()
  if (!assignment) return { ok: false as const, error: "Assignment not found" }
  const access = await getCourseAccess(userId, assignment.course.toString())
  if (!access) return { ok: false as const, error: "Assignment not found" }
  if (!access.entitlements.assignments) return { ok: false as const, error: "Assignments aren't included in your plan" }
  return { ok: true as const, assignment, access }
}

export async function getAssignmentForStudent(
  assignmentId: string
): Promise<{ success: true; data: StudentAssignment } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }
    if (!OBJECT_ID.test(assignmentId)) return { success: false, error: "Assignment not found" }

    const gate = await studentAssignmentGate(user.id, assignmentId)
    if (!gate.ok) return { success: false, error: gate.error }

    const [course, submission] = await Promise.all([
      Course.findById(gate.assignment.course).select("title").lean(),
      Submission.findOne({ assignment: gate.assignment._id, user: user.id }).lean(),
    ])

    return {
      success: true,
      data: {
        id: gate.assignment._id.toString(),
        courseId: gate.assignment.course.toString(),
        courseTitle: course?.title ?? "",
        title: gate.assignment.title,
        instructions: gate.assignment.instructions ?? "",
        dueAt: gate.assignment.dueAt ? gate.assignment.dueAt.toISOString() : null,
        kind: gate.assignment.kind ?? "assignment",
        submission: submission
          ? {
              id: submission._id.toString(),
              text: submission.text ?? "",
              files: (submission.files ?? []).map((file, index) => ({
                index,
                key: file.key,
                filename: file.filename || `File ${index + 1}`,
                mimeType: file.mimeType ?? "",
                sizeBytes: file.sizeBytes ?? 0,
              })),
              submittedAt: submission.submittedAt.toISOString(),
              status: submission.status,
              grade: submission.grade ?? null,
              feedback: submission.feedback ?? "",
              late: lateBy(submission.submittedAt, gate.assignment.dueAt) !== null,
            }
          : null,
      },
    }
  } catch (error) {
    console.error("Get assignment for student error:", error)
    return { success: false, error: "Couldn't load the assignment — try again" }
  }
}

const UploadInput = z.object({
  assignmentId: z.string().regex(OBJECT_ID, "Assignment not found"),
  filename: z.string().trim().min(1, "Choose a file").max(200, "Rename the file to under 200 characters"),
  contentType: z.string().max(200),
  sizeBytes: z.number().int().min(1, "Choose a file").max(MAX_SUBMISSION_BYTES, "Files can be up to 25 MB"),
})

/**
 * A presigned PUT into the PRIVATE resources bucket, inside this student's
 * folder for this assignment. The file goes straight from the browser to R2;
 * refused outright when the private bucket isn't configured.
 */
export async function getSubmissionUploadUrl(
  assignmentId: string,
  filename: string,
  contentType: string,
  sizeBytes: number
): Promise<{ success: true; data: { uploadUrl: string; storageKey: string } } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }

    const parsed = UploadInput.safeParse({ assignmentId, filename, contentType, sizeBytes })
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Choose a file" }
    }

    const gate = await studentAssignmentGate(user.id, parsed.data.assignmentId)
    if (!gate.ok) return { success: false, error: gate.error }
    const existing = await Submission.findOne({ assignment: gate.assignment._id, user: user.id }).select("status").lean()
    if (existing?.status === "graded") return { success: false, error: "This assignment has already been graded" }
    if (!SUBMISSION_MIME.has(parsed.data.contentType)) return { success: false, error: MIME_ERROR }
    if (!hasPrivateResourceBucket()) return { success: false, error: "File uploads aren't available right now" }

    const storageKey = generateSubmissionKey(parsed.data.assignmentId, user.id, parsed.data.filename)
    // The declared size is signed in as Content-Length, so a PUT of any other size fails
    // the signature (R2's enforcement is checked on staging, runbook B7).
    const { uploadUrl } = await generatePresignedUploadUrl(
      storageKey,
      parsed.data.contentType,
      900,
      R2_RESOURCE_BUCKET,
      parsed.data.sizeBytes
    )
    return { success: true, data: { uploadUrl, storageKey } }
  } catch (error) {
    console.error("Submission upload URL error:", error)
    return { success: false, error: "Couldn't prepare the upload — try again" }
  }
}

const SubmitInput = z
  .object({
    assignmentId: z.string().regex(OBJECT_ID, "Assignment not found"),
    text: z.string().trim().max(10000, "Keep your answer under 10,000 characters"),
    files: z
      .array(
        z.object({
          key: z.string().min(1, "Upload your files again").max(300, "Upload your files again"),
          filename: z.string().trim().min(1, "Upload your files again").max(200, "Upload your files again"),
          mimeType: z.string().max(200),
          sizeBytes: z.number().int().min(0).max(MAX_SUBMISSION_BYTES, "Files can be up to 25 MB"),
        })
      )
      .max(MAX_SUBMISSION_FILES, "Attach up to three files"),
  })
  .refine((value) => value.text.length > 0 || value.files.length > 0, {
    message: "Write an answer or attach a file",
  })

/**
 * Submit or resubmit (until graded). Files must already be uploaded through
 * getSubmissionUploadUrl — only keys inside this student's own folder are accepted.
 */
export async function submitAssignment(input: {
  assignmentId: string
  text: string
  files: { key: string; filename: string; mimeType: string; sizeBytes: number }[]
}): Promise<{ success: true; data: { submittedAt: string } } | { success: false; error: string }> {
  try {
    await connectDB()
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "You need to be signed in" }

    const parsed = SubmitInput.safeParse(input)
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Check your submission and try again" }
    }

    const gate = await studentAssignmentGate(user.id, parsed.data.assignmentId)
    if (!gate.ok) return { success: false, error: gate.error }

    // A graded student hears that first, whatever else is wrong with the resubmission.
    const existing = await Submission.findOne({ assignment: gate.assignment._id, user: user.id }).select("status").lean()
    if (existing?.status === "graded") return { success: false, error: "This assignment has already been graded" }

    const prefix = submissionKeyPrefix(parsed.data.assignmentId, user.id)
    const files = parsed.data.files
    if (files.some((file) => !file.key.startsWith(prefix) || file.key.includes(".."))) {
      return { success: false, error: "Upload your files again" }
    }
    if (files.some((file) => !SUBMISSION_MIME.has(file.mimeType))) return { success: false, error: MIME_ERROR }
    if (files.length > 0 && !hasPrivateResourceBucket()) {
      return { success: false, error: "File uploads aren't available right now" }
    }

    const submittedAt = new Date()
    // One row per student per assignment. A graded row can't match the filter,
    // so a race with grading hits the unique index instead of overwriting a grade.
    const write = () =>
      Submission.findOneAndUpdate(
        { assignment: gate.assignment._id, user: user.id, status: { $ne: "graded" } },
        {
          $set: { text: parsed.data.text, files, status: "submitted", submittedAt },
          $setOnInsert: { course: gate.assignment.course, enrollment: gate.access.enrollmentId },
        },
        { upsert: true, new: true, runValidators: true }
      )
    let saved: Awaited<ReturnType<typeof write>>
    try {
      saved = await write()
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
      // The filter's status clause turns off MongoDB's own duplicate-key upsert retry, so the
      // losing insert of a double submit lands here too. Only a graded row is a real refusal.
      const current = await Submission.findOne({ assignment: gate.assignment._id, user: user.id }).select("status").lean()
      if (current?.status === "graded") return { success: false, error: "This assignment has already been graded" }
      try {
        saved = await write()
      } catch (retryError) {
        if (isDuplicateKey(retryError)) return { success: false, error: "This assignment has already been graded" }
        throw retryError
      }
    }

    // Handing it in earns points once per submission row; resubmitting doesn't pay again.
    if (saved) {
      void awardPoints({
        userId: user.id,
        courseId: gate.assignment.course,
        kind: "assignment_submitted",
        points: POINTS.assignment_submitted,
        key: pointKey.assignmentSubmitted(saved._id.toString()),
      })
    }

    // The owner and the program's assigned faculty all grade it.
    void courseTeacherIds(gate.assignment.course.toString(), gate.access.packageKey)
      .catch(() => [gate.access.course.instructorId])
      .then((ids) =>
        notifyUsers(ids, {
          type: "course",
          title: "New assignment submission",
          body: `${fullName(user, "A student")} submitted ${gate.assignment.title}.`.slice(0, 500),
          href: `/instructor/courses/${gate.assignment.course.toString()}/assignments`,
          courseId: gate.assignment.course.toString(),
        })
      )

    revalidatePath(`/dashboard/assignments/${parsed.data.assignmentId}`)
    revalidatePath(`/instructor/courses/${gate.assignment.course.toString()}/assignments`)
    return { success: true, data: { submittedAt: submittedAt.toISOString() } }
  } catch (error) {
    console.error("Submit assignment error:", error)
    return { success: false, error: "Couldn't submit — try again" }
  }
}
