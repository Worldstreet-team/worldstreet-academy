"use server"

import { randomUUID } from "crypto"
import { revalidatePath } from "next/cache"
import { Types, type HydratedDocument } from "mongoose"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import {
  Exam,
  Question,
  ExamAttempt,
  Course,
  Enrollment,
  Lesson,
  Assignment,
  Submission,
  type IExamSettings,
  type QuestionType,
  type AttemptStatus,
  type ICoursePackage,
  type PackageKey,
  type AssignmentKind,
} from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth/actions"
import { notifyUser } from "@/lib/notify"
import { PACKAGE_LABEL, canAccessLesson, effectiveLessonTier, entitlementsFor, lowestPackageWith } from "@/lib/entitlements"
import type { CourseFormat } from "@/lib/course-format"
import { saveWithCertificateId } from "@/lib/certificate-id"
import { POINTS, awardPoints, pointKey } from "@/lib/points"

/* ═══════════════════ helpers ═══════════════════ */

async function initAction() {
  const [, currentUser] = await Promise.all([connectDB(), getCurrentUser()])
  return currentUser
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/**
 * Course owner or ADMIN — the instructor-side authz gate. Faculty only: a
 * marketplace seller owns courses too, but exams (which can gate
 * certificates) are a faculty tool.
 */
async function requireCourseOwner(courseId: string) {
  const user = await initAction()
  if (!user) throw new Error("Not authenticated")
  if (user.role !== "INSTRUCTOR" && user.role !== "ADMIN") throw new Error("Not your course")
  assertId(courseId)
  const course = await Course.findById(courseId).select("instructor title examRequired status")
  if (!course) throw new Error("Course not found")
  if (course.instructor.toString() !== user.id && user.role !== "ADMIN") {
    throw new Error("Not your course")
  }
  return { user, course }
}

const OBJECT_ID = /^[a-f0-9]{24}$/

/**
 * Ids arrive from the browser untyped. An object such as {"$ne": null} would
 * reach Mongo as an operator: the owner check would pass on one course while
 * the exam query matched another's (its answers), or a learner could sit a
 * course's exam against an enrollment in a different one.
 */
function assertId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !OBJECT_ID.test(value)) throw new Error("Not found")
}

/** Filter for the two exam flavors: course final vs per-lesson knowledge check. */
function examFilter(courseId: string, lessonId?: string | null) {
  assertId(courseId)
  if (lessonId) assertId(lessonId)
  return lessonId
    ? { course: courseId, scope: "lesson" as const, lesson: lessonId }
    : { course: courseId, scope: "final" as const }
}

/* ═══════════════════ instructor: exam builder ═══════════════════ */

export type ExamSettingsInput = Partial<IExamSettings>

// The model's bounds, checked here: an update doesn't run schema validators.
const ExamSettingsSchema = z
  .object({
    durationMinutes: z.number().int().min(5).max(240),
    passMarkPercent: z.number().int().min(1).max(100),
    maxAttempts: z.number().int().min(0).max(20),
    shuffleQuestions: z.boolean(),
    shuffleOptions: z.boolean(),
    showResults: z.boolean(),
  })
  .partial()
  .strict()

export type InstructorQuestion = {
  id: string
  type: QuestionType
  prompt: string
  options: { id: string; text: string }[]
  correctOptionIds: string[]
  points: number
  order: number
}

export type InstructorExam = {
  id: string
  courseId: string
  /** The program's title, for the breadcrumb. */
  courseTitle: string
  scope: "final" | "lesson"
  lessonId: string | null
  title: string
  instructions: string
  status: "draft" | "published"
  settings: IExamSettings
  questionCount: number
  totalPoints: number
  examRequired: boolean
  questions: InstructorQuestion[]
}

export async function getCourseExamForInstructor(
  courseId: string,
  lessonId?: string | null
): Promise<InstructorExam | null | "not_yours"> {
  try {
    const { course } = await requireCourseOwner(courseId)
    const exam = await Exam.findOne(examFilter(courseId, lessonId))
    if (!exam) return null

    const questions = await Question.find({ exam: exam._id })
      .select("+correctOptionIds")
      .sort({ order: 1, createdAt: 1 })

    return {
      id: exam._id.toString(),
      courseId,
      courseTitle: course.title,
      scope: (exam.scope ?? "final") as "final" | "lesson",
      lessonId: exam.lesson ? exam.lesson.toString() : null,
      title: exam.title,
      instructions: exam.instructions,
      status: exam.status,
      // A plain copy: the Mongoose subdocument can't cross to a client component.
      settings: {
        durationMinutes: exam.settings.durationMinutes,
        passMarkPercent: exam.settings.passMarkPercent,
        maxAttempts: exam.settings.maxAttempts,
        shuffleQuestions: exam.settings.shuffleQuestions,
        shuffleOptions: exam.settings.shuffleOptions,
        showResults: exam.settings.showResults,
      },
      questionCount: exam.questionCount,
      totalPoints: exam.totalPoints,
      examRequired: !!course.examRequired,
      questions: questions.map((q) => ({
        id: q._id.toString(),
        type: q.type,
        prompt: q.prompt,
        options: q.options.map((o) => ({ id: o.id, text: o.text })),
        correctOptionIds: [...q.correctOptionIds],
        points: q.points,
        order: q.order,
      })),
    }
  } catch (error) {
    // Assigned faculty teach a program but don't edit its exam (OWNER scope):
    // say so, rather than offer a "Create exam" form for an exam that exists.
    if (error instanceof Error && error.message === "Not your course") return "not_yours"
    console.error("Get instructor exam error:", error)
    return null
  }
}

export async function upsertExam(
  courseId: string,
  input: { title: string; instructions?: string; settings?: ExamSettingsInput; lessonId?: string | null }
) {
  try {
    const { user, course } = await requireCourseOwner(courseId)

    const title = input.title?.trim()
    if (!title || title.length < 3) return { success: false, error: "Give the exam a title" }
    const settings = input.settings ? ExamSettingsSchema.safeParse(input.settings) : null
    if (settings && !settings.success) {
      return { success: false, error: "Check the settings: 5–240 minutes, a pass mark of 1–100% and up to 20 attempts" }
    }

    if (input.lessonId) {
      const { Lesson } = await import("@/lib/db/models")
      const lesson = await Lesson.findOne({ _id: input.lessonId, course: courseId }).select("_id")
      if (!lesson) return { success: false, error: "Lesson not found in this course" }
    }

    const exam = await Exam.findOneAndUpdate(
      examFilter(courseId, input.lessonId),
      {
        $set: {
          title,
          instructions: input.instructions?.trim() ?? "",
          ...(settings?.success
            ? Object.fromEntries(
                Object.entries(settings.data).map(([k, v]) => [`settings.${k}`, v])
              )
            : {}),
        },
        $setOnInsert: {
          course: course._id,
          scope: input.lessonId ? "lesson" : "final",
          lesson: input.lessonId ?? null,
          instructor: user.id,
          status: "draft",
        },
      },
      { new: true, upsert: true }
    )

    revalidatePath(`/instructor/courses/${courseId}/exam`)
    return { success: true, examId: exam._id.toString() }
  } catch (error) {
    console.error("Upsert exam error:", error)
    return { success: false, error: error instanceof Error ? error.message : "Failed to save exam" }
  }
}

async function refreshExamCounters(examId: Types.ObjectId) {
  const agg = await Question.aggregate([
    { $match: { exam: examId } },
    { $group: { _id: null, count: { $sum: 1 }, points: { $sum: "$points" } } },
  ])
  await Exam.updateOne(
    { _id: examId },
    { $set: { questionCount: agg[0]?.count ?? 0, totalPoints: agg[0]?.points ?? 0 } }
  )
}

export type QuestionInput = {
  type: QuestionType
  prompt: string
  options: string[]
  /** Indexes into `options` that are correct. */
  correctIndexes: number[]
  points?: number
}

function validateQuestion(input: QuestionInput): string | null {
  if (!input.prompt?.trim() || input.prompt.trim().length < 5) return "Question prompt is too short"
  const opts = (input.options ?? []).map((o) => o.trim()).filter(Boolean)
  if (opts.length < 2) return "Add at least two options"
  if (opts.length > 8) return "At most 8 options"
  const correct = [...new Set(input.correctIndexes ?? [])].filter((i) => i >= 0 && i < opts.length)
  if (correct.length === 0) return "Mark at least one correct option"
  if (input.type === "single" && correct.length !== 1) return "Single-choice questions need exactly one correct option"
  return null
}

export async function addExamQuestion(courseId: string, input: QuestionInput, lessonId?: string | null) {
  try {
    await requireCourseOwner(courseId)
    const exam = await Exam.findOne(examFilter(courseId, lessonId))
    if (!exam) return { success: false, error: "Create the exam first" }

    const invalid = validateQuestion(input)
    if (invalid) return { success: false, error: invalid }

    const opts = input.options.map((o) => o.trim()).filter(Boolean)
    const options = opts.map((text) => ({ id: randomUUID().slice(0, 8), text }))
    const correctOptionIds = [...new Set(input.correctIndexes)]
      .filter((i) => i >= 0 && i < options.length)
      .map((i) => options[i].id)

    const last = await Question.findOne({ exam: exam._id }).sort({ order: -1 }).select("order")
    await Question.create({
      exam: exam._id,
      type: input.type,
      prompt: input.prompt.trim(),
      options,
      correctOptionIds,
      points: Math.max(1, Math.min(100, input.points ?? 1)),
      order: (last?.order ?? 0) + 1,
    })
    await refreshExamCounters(exam._id)

    revalidatePath(`/instructor/courses/${courseId}/exam`)
    return { success: true }
  } catch (error) {
    console.error("Add question error:", error)
    return { success: false, error: "Failed to add question" }
  }
}

export async function updateExamQuestion(
  courseId: string,
  questionId: string,
  input: QuestionInput,
  lessonId?: string | null
) {
  try {
    await requireCourseOwner(courseId)
    assertId(questionId)
    const exam = await Exam.findOne(examFilter(courseId, lessonId)).select("_id")
    if (!exam) return { success: false, error: "Exam not found" }

    const invalid = validateQuestion(input)
    if (invalid) return { success: false, error: invalid }

    const opts = input.options.map((o) => o.trim()).filter(Boolean)
    const options = opts.map((text) => ({ id: randomUUID().slice(0, 8), text }))
    const correctOptionIds = [...new Set(input.correctIndexes)]
      .filter((i) => i >= 0 && i < options.length)
      .map((i) => options[i].id)

    const updated = await Question.findOneAndUpdate(
      { _id: questionId, exam: exam._id },
      {
        $set: {
          type: input.type,
          prompt: input.prompt.trim(),
          options,
          correctOptionIds,
          points: Math.max(1, Math.min(100, input.points ?? 1)),
        },
      }
    )
    if (!updated) return { success: false, error: "Question not found" }
    await refreshExamCounters(exam._id)

    revalidatePath(`/instructor/courses/${courseId}/exam`)
    return { success: true }
  } catch (error) {
    console.error("Update question error:", error)
    return { success: false, error: "Failed to update question" }
  }
}

export async function deleteExamQuestion(courseId: string, questionId: string, lessonId?: string | null) {
  try {
    await requireCourseOwner(courseId)
    assertId(questionId)
    const exam = await Exam.findOne(examFilter(courseId, lessonId)).select("_id")
    if (!exam) return { success: false, error: "Exam not found" }

    await Question.deleteOne({ _id: questionId, exam: exam._id })
    await refreshExamCounters(exam._id)

    revalidatePath(`/instructor/courses/${courseId}/exam`)
    return { success: true }
  } catch (error) {
    console.error("Delete question error:", error)
    return { success: false, error: "Failed to delete question" }
  }
}

export async function setExamPublished(courseId: string, published: boolean, lessonId?: string | null) {
  try {
    await requireCourseOwner(courseId)
    const exam = await Exam.findOne(examFilter(courseId, lessonId))
    if (!exam) return { success: false, error: "Create the exam first" }

    if (published && exam.questionCount === 0) {
      return { success: false, error: "Add at least one question before publishing" }
    }
    exam.status = published ? "published" : "draft"
    await exam.save()

    // Unpublishing a FINAL exam that gates completion would strand students —
    // flip the gate off with it. (Lesson quizzes never gate anything in v1.)
    if (!published && (exam.scope ?? "final") === "final") {
      await Course.updateOne({ _id: courseId }, { $set: { examRequired: false } })
    }

    revalidatePath(`/instructor/courses/${courseId}/exam`)
    return { success: true }
  } catch (error) {
    console.error("Publish exam error:", error)
    return { success: false, error: "Failed to update exam" }
  }
}

export async function setCourseExamRequired(courseId: string, required: boolean) {
  try {
    await requireCourseOwner(courseId)
    if (required) {
      const exam = await Exam.findOne({ course: courseId, scope: "final" }).select("status questionCount")
      if (!exam || exam.status !== "published" || exam.questionCount === 0) {
        return { success: false, error: "Publish the exam (with questions) before requiring it" }
      }
    }
    await Course.updateOne({ _id: courseId }, { $set: { examRequired: required } })
    revalidatePath(`/instructor/courses/${courseId}/exam`)
    return { success: true }
  } catch (error) {
    console.error("Set exam required error:", error)
    return { success: false, error: "Failed to update the requirement" }
  }
}

/* ═══════════════════ student: status + runner ═══════════════════ */

/**
 * Package gate for an assessment. A final exam belongs to the assessment &
 * certificate entitlement; a knowledge check follows its
 * lesson's tier. null = open.
 */
async function examPackageLock(
  course: { packages?: ICoursePackage[] | null; format: CourseFormat | null | undefined },
  enrollment: { packageKey?: PackageKey | null },
  lessonId: string | null | undefined
): Promise<{ requiredLabel: string | null } | null> {
  if (lessonId) {
    const lesson = await Lesson.findById(lessonId).select("minPackageKey isFree").lean()
    if (!lesson || canAccessLesson(course, lesson, enrollment)) return null
    const tier = effectiveLessonTier(course, lesson)
    return { requiredLabel: tier ? PACKAGE_LABEL[tier] : null }
  }
  if (entitlementsFor(course, enrollment).certificate) return null
  const tier = lowestPackageWith(course, "certificate")
  return { requiredLabel: tier ? PACKAGE_LABEL[tier] : null }
}

export type StudentExamStatus = {
  hasExam: boolean
  examRequired: boolean
  /** The program's title, for the breadcrumb. */
  courseTitle: string
  title: string
  instructions: string
  durationMinutes: number
  passMarkPercent: number
  maxAttempts: number
  questionCount: number
  attemptsUsed: number
  attemptsLeft: number | null
  examPassed: boolean
  bestScorePercent: number | null
  /** Lessons finished — the exam unlocks at 100%. */
  eligible: boolean
  progress: number
  activeAttemptId: string | null
  lastResult: { status: AttemptStatus; scorePercent: number | null } | null
  /** 2026-11-12: a finished attempt can be reopened marked (getLastExamResult; the exam shows results). */
  reviewAvailable: boolean
  /** Set when the student's package doesn't include this assessment — show a lock notice, never a start button. */
  packageLock: { requiredLabel: string | null } | null
}

export async function getStudentExamStatus(
  courseId: string,
  lessonId?: string | null
): Promise<StudentExamStatus | null> {
  try {
    const user = await initAction()
    if (!user) return null

    const [course, exam, enrollment] = await Promise.all([
      Course.findById(courseId).select("title examRequired packages format").lean(),
      Exam.findOne({ ...examFilter(courseId, lessonId), status: "published" }).lean(),
      Enrollment.findOne({ user: user.id, course: courseId, status: { $in: ["active", "completed"] } }).lean(),
    ])
    if (!course) return null
    const isLessonQuiz = !!lessonId
    const packageLock = enrollment ? await examPackageLock(course, enrollment, lessonId) : null
    // A package without the assessment & certificate completes on its lessons:
    // the exam gate doesn't apply to it.
    const examRequired = !isLessonQuiz && !!course.examRequired && !packageLock
    if (!exam || !enrollment) {
      return {
        hasExam: !!exam,
        examRequired,
        courseTitle: course.title,
        title: exam?.title ?? "",
        instructions: exam?.instructions ?? "",
        durationMinutes: exam?.settings.durationMinutes ?? 0,
        passMarkPercent: exam?.settings.passMarkPercent ?? 0,
        maxAttempts: exam?.settings.maxAttempts ?? 0,
        questionCount: exam?.questionCount ?? 0,
        attemptsUsed: 0,
        attemptsLeft: null,
        examPassed: false,
        bestScorePercent: null,
        eligible: false,
        progress: enrollment?.progress ?? 0,
        activeAttemptId: null,
        lastResult: null,
        reviewAvailable: false,
        packageLock,
      }
    }

    const [attemptsUsed, active, last] = await Promise.all([
      ExamAttempt.countDocuments({ user: user.id, exam: exam._id, status: { $ne: "in_progress" } }),
      ExamAttempt.findOne({ user: user.id, exam: exam._id, status: "in_progress" }).select("_id").lean(),
      ExamAttempt.findOne({ user: user.id, exam: exam._id, status: { $ne: "in_progress" } })
        .sort({ createdAt: -1 })
        .select("status scorePercent")
        .lean(),
    ])

    const max = exam.settings.maxAttempts
    return {
      hasExam: true,
      examRequired,
      courseTitle: course.title,
      title: exam.title,
      instructions: exam.instructions ?? "",
      durationMinutes: exam.settings.durationMinutes,
      passMarkPercent: exam.settings.passMarkPercent,
      maxAttempts: max,
      questionCount: exam.questionCount,
      attemptsUsed,
      attemptsLeft: max === 0 ? null : Math.max(0, max - attemptsUsed),
      examPassed: isLessonQuiz ? (last?.status === "passed") : !!enrollment.examPassed,
      bestScorePercent: isLessonQuiz ? (last?.scorePercent ?? null) : (enrollment.bestScorePercent ?? null),
      // Final exams unlock at 100% progress; knowledge checks just need enrollment.
      eligible: packageLock ? false : isLessonQuiz ? true : (enrollment.progress ?? 0) >= 100,
      progress: enrollment.progress ?? 0,
      activeAttemptId: active ? active._id.toString() : null,
      lastResult: last ? { status: last.status, scorePercent: last.scorePercent ?? null } : null,
      reviewAvailable: !!last && exam.settings.showResults !== false,
      packageLock,
    }
  } catch (error) {
    console.error("Get exam status error:", error)
    return null
  }
}

/* ═══════════════════ student: assignments (spec §12, D7 lite) ═══════════════════ */

export type MyAssessment = {
  /** Exam id — or assignment id when scope is "assignment". */
  id: string
  courseId: string
  courseTitle: string
  title: string
  scope: "final" | "lesson" | "assignment"
  lessonId: string | null
  status: "not_started" | "in_progress" | "passed" | "failed" | "locked" | "submitted" | "graded"
  /** Assignments only: due date (ISO) when set. */
  dueAt: string | null
  /** Assignments only: `project` or `assignment`; null for exams. */
  kind: AssignmentKind | null
  href: string
  /** Exams: finished attempts (status ≠ "in_progress"). Assignments: null. */
  attemptsUsed: number | null
  /** Exams: the exam's attempt limit, 0 = unlimited. Assignments: null. */
  maxAttempts: number | null
  /** Exams: the best finished score, 0–100; null before any. Assignments: null. */
  bestScorePercent: number | null
  /** Exams: the pass mark, 1–100. Assignments: null. */
  passMarkPercent: number | null
}

const ASSESSMENT_STATUS_ORDER: Record<MyAssessment["status"], number> = {
  in_progress: 0,
  not_started: 1,
  failed: 2,
  locked: 3,
  submitted: 4,
  passed: 5,
  graded: 6,
}

/** Within a course: knowledge checks, then the final exam, then assignments. */
const ASSESSMENT_SCOPE_ORDER: Record<MyAssessment["scope"], number> = { lesson: 0, final: 1, assignment: 2 }

type AssessmentAttempt = { _id: Types.ObjectId; status: AttemptStatus; submittedAt: Date | null; createdAt: Date; scorePercent: number | null }

/**
 * The attempt the exam runner itself would treat as authoritative: newest by
 * `submittedAt` (falling back to `createdAt` for one with none — an in-flight
 * attempt has neither, so it's filtered out first), ties broken by `_id`.
 * Mirrors `getStudentExamStatus`'s own "last" lookup so a retake never
 * disagrees between the tile and the runner.
 */
function latestFinishedAttempt(history: AssessmentAttempt[]): AssessmentAttempt | null {
  let latest: AssessmentAttempt | null = null
  for (const attempt of history) {
    if (attempt.status === "in_progress") continue
    if (!latest) {
      latest = attempt
      continue
    }
    const time = (attempt.submittedAt ?? attempt.createdAt).getTime()
    const latestTime = (latest.submittedAt ?? latest.createdAt).getTime()
    if (time > latestTime || (time === latestTime && attempt._id.toString() > latest._id.toString())) {
      latest = attempt
    }
  }
  return latest
}

/**
 * Everything the student can take or submit across their active / completed
 * enrollments — the dashboard's Assignments tile and /dashboard/assignments.
 *
 * Exams (D7 lite): knowledge checks follow their lesson's tier and the final
 * exam follows `certificate` (the rules behind examPackageLock); a final also
 * needs 100% progress to start, exactly like `startExamAttempt` — short of that
 * it's `locked`, never a false `not_started`. Exams are NOT gated on the
 * `assignments` entitlement.
 *
 * Exam rows also carry attempts used, the attempt limit, the best finished
 * score and the pass mark (null on assignments).
 *
 * Practical assignments (Phase 7): published ones on programs whose package
 * includes `assignments`, with the student's submission state. Bulk queries
 * only, whatever the number of courses.
 */
export async function getMyAssessments(): Promise<MyAssessment[]> {
  try {
    const user = await initAction()
    if (!user) return []

    const enrollments = await Enrollment.find({ user: user.id, status: { $in: ["active", "completed"] } })
      .select("course packageKey examPassed progress bestScorePercent")
      .lean()
    if (enrollments.length === 0) return []
    const courseIds = enrollments.map((e) => e.course)

    const [courses, exams] = await Promise.all([
      Course.find({ _id: { $in: courseIds } }).select("title packages format").lean(),
      Exam.find({ course: { $in: courseIds }, status: "published" }).select("course scope lesson title settings.passMarkPercent settings.maxAttempts").lean(),
    ])
    const coursesById = new Map(courses.map((c) => [c._id.toString(), c]))
    const enrollmentsByCourse = new Map(enrollments.map((e) => [e.course.toString(), e]))
    // Assignments are a package service: only programs whose package includes them.
    const assignmentCourseIds = enrollments.flatMap((e) => {
      const course = coursesById.get(e.course.toString())
      return course && entitlementsFor(course, e).assignments ? [e.course] : []
    })

    const quizLessonIds = exams.flatMap((exam) => (exam.scope === "lesson" && exam.lesson ? [exam.lesson] : []))
    const [lessons, attempts, assignments] = await Promise.all([
      Lesson.find({ _id: { $in: quizLessonIds } }).select("course minPackageKey isFree").lean(),
      ExamAttempt.find({ user: user.id, exam: { $in: exams.map((exam) => exam._id) } })
        .select("exam status submittedAt createdAt scorePercent")
        .lean(),
      Assignment.find({ course: { $in: assignmentCourseIds }, status: "published" })
        .select("course title dueAt kind")
        .lean(),
    ])
    const submissions = await Submission.find({ user: user.id, assignment: { $in: assignments.map((a) => a._id) } })
      .select("assignment status")
      .lean()

    const lessonsById = new Map(lessons.map((l) => [l._id.toString(), l]))
    // Grouped per exam; latestFinishedAttempt() below picks the authoritative one.
    const attemptsByExam = new Map<string, AssessmentAttempt[]>()
    for (const attempt of attempts) {
      const key = attempt.exam.toString()
      const list = attemptsByExam.get(key) ?? []
      list.push(attempt)
      attemptsByExam.set(key, list)
    }

    const rows: MyAssessment[] = []
    for (const exam of exams) {
      const courseId = exam.course.toString()
      const course = coursesById.get(courseId)
      const enrollment = enrollmentsByCourse.get(courseId)
      if (!course || !enrollment) continue

      // Legacy exams without a scope are finals (the schema default).
      const isQuiz = exam.scope === "lesson"
      let lessonId: string | null = null
      if (isQuiz) {
        const lesson = exam.lesson ? lessonsById.get(exam.lesson.toString()) : undefined
        if (!lesson || lesson.course.toString() !== courseId || !canAccessLesson(course, lesson, enrollment)) continue
        lessonId = lesson._id.toString()
      } else if (!entitlementsFor(course, enrollment).certificate) {
        continue
      }

      const history = attemptsByExam.get(exam._id.toString()) ?? []
      const inProgress = history.some((a) => a.status === "in_progress")
      const finished = latestFinishedAttempt(history)
      const finishedAttempts = history.filter((a) => a.status !== "in_progress")
      let bestScorePercent: number | null = null
      for (const a of finishedAttempts) {
        if (a.scorePercent != null && (bestScorePercent === null || a.scorePercent > bestScorePercent)) {
          bestScorePercent = a.scorePercent
        }
      }
      if (!isQuiz && enrollment.bestScorePercent != null) {
        bestScorePercent = Math.max(bestScorePercent ?? 0, enrollment.bestScorePercent)
      }

      const status: MyAssessment["status"] = isQuiz
        ? inProgress
          ? "in_progress"
          : finished
            ? finished.status === "passed"
              ? "passed"
              : "failed"
            : "not_started"
        : enrollment.examPassed
          ? "passed"
          : inProgress
            ? "in_progress"
            : (enrollment.progress ?? 0) < 100
              ? "locked"
              : finished && finished.status !== "passed"
                ? "failed"
                : "not_started"

      rows.push({
        id: exam._id.toString(),
        courseId,
        courseTitle: course.title,
        title: exam.title,
        scope: isQuiz ? "lesson" : "final",
        lessonId,
        status,
        dueAt: null,
        kind: null,
        href: isQuiz ? `/dashboard/courses/${courseId}/learn/${lessonId}` : `/dashboard/courses/${courseId}/exam`,
        attemptsUsed: finishedAttempts.length,
        maxAttempts: exam.settings?.maxAttempts ?? 3,
        bestScorePercent,
        passMarkPercent: exam.settings?.passMarkPercent ?? 70,
      })
    }

    const submissionStatus = new Map(submissions.map((s) => [s.assignment.toString(), s.status]))
    for (const assignment of assignments) {
      const courseId = assignment.course.toString()
      const id = assignment._id.toString()
      rows.push({
        id,
        courseId,
        courseTitle: coursesById.get(courseId)?.title ?? "",
        title: assignment.title,
        scope: "assignment",
        lessonId: null,
        status: submissionStatus.get(id) ?? "not_started",
        dueAt: assignment.dueAt ? assignment.dueAt.toISOString() : null,
        kind: assignment.kind ?? "assignment",
        href: `/dashboard/assignments/${id}`,
        attemptsUsed: null,
        maxAttempts: null,
        bestScorePercent: null,
        passMarkPercent: null,
      })
    }

    return rows.sort(
      (a, b) =>
        ASSESSMENT_STATUS_ORDER[a.status] - ASSESSMENT_STATUS_ORDER[b.status] ||
        a.courseTitle.localeCompare(b.courseTitle) ||
        ASSESSMENT_SCOPE_ORDER[a.scope] - ASSESSMENT_SCOPE_ORDER[b.scope] ||
        a.title.localeCompare(b.title)
    )
  } catch (error) {
    console.error("Get my assessments error:", error)
    return []
  }
}

export type RunnerQuestion = {
  id: string
  type: QuestionType
  prompt: string
  points: number
  options: { id: string; text: string }[]
}

export type RunnerPayload = {
  attemptId: string
  deadlineAt: string
  /**
   * Time left by the server's clock when the paper was sent. The runner counts
   * down from this, not from `deadlineAt` against the device clock: a phone set
   * minutes fast used to auto-submit early (2026-11-12).
   */
  remainingMs: number
  durationMinutes: number
  passMarkPercent: number
  questions: RunnerQuestion[]
  savedAnswers: Record<string, string[]>
}

/** Answers sent with a submit this long after the deadline still count (a slow network, the auto-submit's own trip). */
const SUBMIT_GRACE_MS = 60_000

/**
 * Grade an attempt in place (server-authoritative). `claimed` is false when
 * another request graded it first (a double click, a second tab, the deadline
 * auto-submit racing the button): nothing was written and no side effect ran.
 */
async function gradeAttempt(attempt: HydratedDocument<import("@/lib/db/models").IExamAttempt>) {
  const exam = await Exam.findById(attempt.exam)
  if (!exam) throw new Error("Exam missing")

  // 2026-11-12: only the questions on this learner's paper. One an instructor
  // added after the attempt started was never shown, yet scored as wrong.
  // const questions = await Question.find({ exam: attempt.exam }).select("+correctOptionIds")
  const questions = await Question.find(
    attempt.questionOrder.length > 0
      ? { exam: attempt.exam, _id: { $in: attempt.questionOrder } }
      : { exam: attempt.exam }
  ).select("+correctOptionIds")
  const answerMap = new Map<string, string[]>(
    attempt.answers.map((a: { question: Types.ObjectId; optionIds: string[] }) => [
      a.question.toString(),
      a.optionIds ?? [],
    ])
  )

  let pointsEarned = 0
  let pointsTotal = 0
  for (const q of questions) {
    pointsTotal += q.points
    const given = [...(answerMap.get(q._id.toString()) ?? [])].sort()
    const correct = [...q.correctOptionIds].sort()
    const isCorrect =
      given.length === correct.length && given.every((v, i) => v === correct[i])
    if (isCorrect) pointsEarned += q.points
  }

  const scorePercent = pointsTotal > 0 ? Math.round((pointsEarned / pointsTotal) * 100) : 0
  const passed = scorePercent >= exam.settings.passMarkPercent

  attempt.status = passed ? "passed" : "failed"
  attempt.submittedAt = new Date()
  attempt.scorePercent = scorePercent
  attempt.pointsEarned = pointsEarned
  attempt.pointsTotal = pointsTotal
  // 2026-11-12: the write lands only while the attempt is still in progress,
  // so two submits grade once (each used to notify and touch the enrollment).
  // Mongoose applies `doc.$where` as the save's filter; no match throws.
  attempt.$where = { status: "in_progress" }
  try {
    await attempt.save()
  } catch (error) {
    const stored = await ExamAttempt.findById(attempt._id).select("status").lean()
    if (stored && stored.status !== "in_progress") {
      return { passed, scorePercent, pointsEarned, pointsTotal, showResults: exam.settings.showResults, claimed: false }
    }
    throw error
  }

  // Enrollment side-effects — FINAL exams only. Lesson knowledge checks are
  // practice: their results live on the attempt rows alone.
  const enrollment =
    (exam.scope ?? "final") === "final" ? await Enrollment.findById(attempt.enrollment) : null
  if (enrollment) {
    const best = Math.max(enrollment.bestScorePercent ?? 0, scorePercent)
    enrollment.bestScorePercent = best
    if (passed && !enrollment.examPassed) {
      enrollment.examPassed = true
      enrollment.examPassedAt = new Date()
      // Completion may have been held back purely by the exam gate.
      if ((enrollment.progress ?? 0) >= 100 && enrollment.status === "active") {
        enrollment.status = "completed"
        enrollment.completedAt = new Date()
      }
    }
    // A pass that completes the course also issues its certificate ID.
    await saveWithCertificateId(enrollment)
    // A passed final exam earns its points once per enrollment and exam (retakes don't).
    if (passed) {
      void awardPoints({
        userId: attempt.user,
        courseId: exam.course,
        kind: "exam_passed",
        points: POINTS.exam_passed,
        key: pointKey.examPassed(enrollment._id.toString(), exam._id.toString()),
      })
    }
  }

  return { passed, scorePercent, pointsEarned, pointsTotal, showResults: exam.settings.showResults, claimed: true }
}

export async function startExamAttempt(courseId: string, lessonId?: string | null) {
  return startExamAttemptOnce(courseId, lessonId, false)
}

async function startExamAttemptOnce(
  courseId: string,
  lessonId: string | null | undefined,
  retried: boolean
): Promise<
  | { success: true; runner: RunnerPayload; resumed: boolean }
  | { success: false; error: string; code?: "package_locked" }
> {
  try {
    const user = await initAction()
    if (!user) return { success: false, error: "Not authenticated" }

    const exam = await Exam.findOne({ ...examFilter(courseId, lessonId), status: "published" })
    if (!exam) return { success: false, error: "This course has no published exam" }
    if (exam.questionCount === 0) return { success: false, error: "The exam has no questions yet" }

    const enrollment = await Enrollment.findOne({
      user: user.id,
      course: courseId,
      status: { $in: ["active", "completed"] },
    })
    if (!enrollment) return { success: false, error: "You're not enrolled in this course" }
    const course = await Course.findById(courseId).select("packages format").lean()
    if (course && (await examPackageLock(course, enrollment, lessonId))) {
      return {
        success: false,
        code: "package_locked",
        error: lessonId
          ? "This knowledge check belongs to a lesson outside your plan"
          : "Your plan doesn't include the assessment and certificate",
      }
    }
    if (!lessonId && (enrollment.progress ?? 0) < 100) {
      return { success: false, error: "Finish all lessons first — the exam unlocks at 100% progress" }
    }

    // Resume an in-flight attempt (deadline permitting).
    let attempt = await ExamAttempt.findOne({ user: user.id, exam: exam._id, status: "in_progress" })
    let resumed = false
    if (attempt) {
      if (attempt.deadlineAt.getTime() < Date.now()) {
        await gradeAttempt(attempt) // expired — grade what was saved
        attempt = null
      } else {
        resumed = true
      }
    }

    if (!attempt) {
      const finished = await ExamAttempt.countDocuments({
        user: user.id,
        exam: exam._id,
        status: { $ne: "in_progress" },
      })
      if (exam.settings.maxAttempts > 0 && finished >= exam.settings.maxAttempts) {
        return { success: false, error: "No attempts left for this exam" }
      }

      const questions = await Question.find({ exam: exam._id }).sort({ order: 1 })
      // questionCount is a counter; a paper with no real questions would score 0 and use up an attempt.
      if (questions.length === 0) return { success: false, error: "The exam has no questions yet" }
      const ordered = exam.settings.shuffleQuestions ? shuffled(questions) : questions
      const optionOrder: Record<string, string[]> = {}
      for (const q of ordered) {
        const ids = q.options.map((o) => o.id)
        optionOrder[q._id.toString()] = exam.settings.shuffleOptions ? shuffled(ids) : ids
      }

      const startedAt = new Date()
      attempt = await ExamAttempt.create({
        user: user.id,
        exam: exam._id,
        course: courseId,
        enrollment: enrollment._id,
        attemptNumber: finished + 1,
        status: "in_progress",
        startedAt,
        deadlineAt: new Date(startedAt.getTime() + exam.settings.durationMinutes * 60_000),
        answers: [],
        questionOrder: ordered.map((q) => q._id),
        optionOrder,
      })
    }

    // Build the paper in snapshot order (no correct answers anywhere here).
    const questions = await Question.find({ exam: exam._id })
    const qMap = new Map(questions.map((q) => [q._id.toString(), q]))
    const runnerQuestions: RunnerQuestion[] = attempt.questionOrder
      .map((qid) => qMap.get(qid.toString()))
      .filter((q): q is NonNullable<typeof q> => !!q)
      .map((q) => {
        const order = attempt!.optionOrder[q._id.toString()] ?? q.options.map((o) => o.id)
        const optMap = new Map(q.options.map((o) => [o.id, o.text]))
        return {
          id: q._id.toString(),
          type: q.type,
          prompt: q.prompt,
          points: q.points,
          options: order
            .filter((id) => optMap.has(id))
            .map((id) => ({ id, text: optMap.get(id)! })),
        }
      })

    return {
      success: true,
      resumed,
      runner: {
        attemptId: attempt._id.toString(),
        deadlineAt: attempt.deadlineAt.toISOString(),
        remainingMs: Math.max(0, attempt.deadlineAt.getTime() - Date.now()),
        durationMinutes: exam.settings.durationMinutes,
        passMarkPercent: exam.settings.passMarkPercent,
        questions: runnerQuestions,
        savedAnswers: Object.fromEntries(
          attempt.answers.map((a) => [a.question.toString(), a.optionIds ?? []])
        ),
      },
    }
  } catch (error) {
    // Unique-index race (double-click start in two tabs): the other sitting
    // exists now, so resume it once rather than tell the learner to reload.
    if ((error as { code?: number })?.code === 11000) {
      if (!retried) return startExamAttemptOnce(courseId, lessonId, true)
      return { success: false, error: "You already have this exam open. Reload the page." }
    }
    console.error("Start exam error:", error)
    return { success: false, error: "Failed to start the exam" }
  }
}

export async function saveExamAnswers(
  attemptId: string,
  answers: Record<string, string[]>
): Promise<{ success: boolean; expired?: boolean }> {
  try {
    const user = await initAction()
    if (!user) return { success: false }
    assertId(attemptId)
    if (!answers || typeof answers !== "object") return { success: false }

    const attempt = await ExamAttempt.findOne({ _id: attemptId, user: user.id })
    // 2026-11-12: a graded attempt answers `expired`, so the runner shows the result instead of saving into the void.
    // if (!attempt || attempt.status !== "in_progress") return { success: false }
    if (!attempt) return { success: false }
    if (attempt.status !== "in_progress") return { success: false, expired: true }

    // 5s grace beyond the deadline for in-flight autosaves.
    if (attempt.deadlineAt.getTime() + 5_000 < Date.now()) {
      await gradeAttempt(attempt)
      return { success: false, expired: true }
    }

    const valid = new Set(attempt.questionOrder.map((q) => q.toString()))
    const merged = new Map(attempt.answers.map((a) => [a.question.toString(), a.optionIds]))
    for (const [qid, optionIds] of Object.entries(answers)) {
      if (valid.has(qid) && Array.isArray(optionIds)) {
        merged.set(qid, optionIds.slice(0, 8))
      }
    }
    attempt.answers = [...merged.entries()].map(([qid, optionIds]) => ({
      question: new Types.ObjectId(qid),
      optionIds,
    })) as typeof attempt.answers
    // 2026-11-12: an autosave landing after the submit must not rewrite a graded paper.
    const write = await ExamAttempt.updateOne(
      { _id: attempt._id, status: "in_progress" },
      { $set: { answers: attempt.answers } }
    )
    if (write.matchedCount === 0) return { success: false, expired: true }

    return { success: true }
  } catch (error) {
    console.error("Save answers error:", error)
    return { success: false }
  }
}

/** One question of a marked paper, in the order the learner saw it (2026-11-12). */
export type ExamReviewQuestion = {
  id: string
  type: QuestionType
  prompt: string
  points: number
  options: { id: string; text: string }[]
  /** The learner's choices; empty when left blank. */
  chosen: string[]
  correct: boolean
  /** The right options, only when `answersRevealed` (see attemptReview). */
  correctOptionIds: string[] | null
}

export type ExamResult = {
  status: AttemptStatus
  passed: boolean
  scorePercent: number
  pointsEarned: number
  pointsTotal: number
  passMarkPercent: number
  attemptsLeft: number | null
  courseCompleted: boolean
  /** 2026-11-12: per-question marking; null when the exam's "show results" is off. */
  review: ExamReviewQuestion[] | null
  /** Whether `review` carries the correct answers, not just right or wrong. */
  answersRevealed: boolean
}

/**
 * The marked paper of a finished attempt (2026-11-12: learners saw only their
 * score). Null when the exam's `showResults` is off (the instructor's switch).
 * Each question says right or wrong. The correct options come only for a
 * knowledge check (practice, never gates anything) or a final the learner has
 * passed (this attempt or an earlier one): a failed final with retakes left would hand over the answers, and
 * an admin can reset a learner's attempts, so running out doesn't reveal them.
 * Marked against the current answer key, the questions on this learner's paper
 * only, in their order; a question deleted since is left out.
 */
async function attemptReview(
  attempt: {
    exam: Types.ObjectId
    status: AttemptStatus
    questionOrder: Types.ObjectId[]
    optionOrder?: Record<string, string[]> | null
    answers: { question: Types.ObjectId; optionIds?: string[] | null }[]
  },
  exam: { scope?: string | null; settings: { showResults?: boolean | null } },
  /** The seat's final already passed (an earlier attempt): retaking it gains nothing. */
  passedBefore = false
): Promise<{ review: ExamReviewQuestion[] | null; answersRevealed: boolean }> {
  if (exam.settings.showResults === false || attempt.questionOrder.length === 0) {
    return { review: null, answersRevealed: false }
  }
  const answersRevealed = (exam.scope ?? "final") === "lesson" || attempt.status === "passed" || passedBefore
  const questions = await Question.find({ exam: attempt.exam, _id: { $in: attempt.questionOrder } })
    .select("+correctOptionIds")
    .lean()
  const byId = new Map(questions.map((q) => [q._id.toString(), q]))
  const answerMap = new Map(attempt.answers.map((a) => [a.question.toString(), [...(a.optionIds ?? [])]]))

  const review: ExamReviewQuestion[] = []
  for (const qid of attempt.questionOrder) {
    const q = byId.get(qid.toString())
    if (!q) continue
    const optText = new Map(q.options.map((o) => [o.id, o.text]))
    const order = attempt.optionOrder?.[q._id.toString()] ?? q.options.map((o) => o.id)
    const chosen = (answerMap.get(q._id.toString()) ?? []).filter((id) => optText.has(id))
    const given = [...chosen].sort()
    const right = [...q.correctOptionIds].sort()
    review.push({
      id: q._id.toString(),
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      options: order.filter((id) => optText.has(id)).map((id) => ({ id, text: optText.get(id)! })),
      chosen,
      correct: given.length === right.length && given.every((v, i) => v === right[i]),
      correctOptionIds: answersRevealed ? [...q.correctOptionIds] : null,
    })
  }
  return { review, answersRevealed }
}

export async function submitExamAttempt(
  attemptId: string,
  answers?: Record<string, string[]>
): Promise<{ success: true; result: ExamResult } | { success: false; error: string }> {
  try {
    const user = await initAction()
    if (!user) return { success: false, error: "Not authenticated" }
    assertId(attemptId)

    // let: re-read below when another request graded it first.
    let attempt = await ExamAttempt.findOne({ _id: attemptId, user: user.id })
    if (!attempt) return { success: false, error: "Attempt not found" }

    const exam = await Exam.findById(attempt.exam).select("settings title course scope")
    if (!exam) return { success: false, error: "Exam not found" }

    if (attempt.status === "in_progress") {
      // Fold in any final answers that raced the submit click.
      // 2026-11-12: not once the deadline (and its grace) has passed: a paper
      // kept open past the timer could otherwise be answered without limit.
      // if (answers) {
      if (answers && typeof answers === "object" && Date.now() <= attempt.deadlineAt.getTime() + SUBMIT_GRACE_MS) {
        const valid = new Set(attempt.questionOrder.map((q) => q.toString()))
        const merged = new Map(attempt.answers.map((a) => [a.question.toString(), a.optionIds]))
        for (const [qid, optionIds] of Object.entries(answers)) {
          if (valid.has(qid) && Array.isArray(optionIds)) merged.set(qid, optionIds.slice(0, 8))
        }
        attempt.answers = [...merged.entries()].map(([qid, optionIds]) => ({
          question: new Types.ObjectId(qid),
          optionIds,
        })) as typeof attempt.answers
      }
      const graded = await gradeAttempt(attempt)
      // 2026-11-12: only the request that graded it notifies and reports here.
      if (graded.claimed) {
        const finished = await ExamAttempt.countDocuments({
          user: user.id,
          exam: attempt.exam,
          status: { $ne: "in_progress" },
        })
        const max = exam.settings.maxAttempts
        // 2026-11-12: examPassed too, for the marked paper. Was: .select("status")
        const enrollment = await Enrollment.findById(attempt.enrollment).select("status examPassed").lean()

        if (graded.passed) {
          const isFinal = (exam.scope ?? "final") === "final"
          void notifyUser(user.id, {
            type: "course",
            title: `You passed ${exam.title}`,
            body: isFinal
              ? `Score: ${graded.scorePercent}% — your certificate is unlocked.`
              : `Knowledge check score: ${graded.scorePercent}%. Keep going!`,
            href: isFinal
              ? `/dashboard/courses/${exam.course.toString()}/certificate`
              : `/dashboard/courses/${exam.course.toString()}`,
            courseId: exam.course.toString(),
          })
        }

        revalidatePath(`/dashboard/courses/${exam.course.toString()}`)
        revalidatePath("/dashboard/certificates")

        return {
          success: true,
          result: {
            status: attempt.status,
            passed: graded.passed,
            scorePercent: graded.scorePercent,
            pointsEarned: graded.pointsEarned,
            pointsTotal: graded.pointsTotal,
            passMarkPercent: exam.settings.passMarkPercent,
            attemptsLeft: max === 0 ? null : Math.max(0, max - finished),
            courseCompleted: enrollment?.status === "completed",
            ...(await attemptReview(attempt, exam, !!enrollment?.examPassed)),
          },
        }
      }
      // Another request graded it first: report what it recorded, below.
      attempt = (await ExamAttempt.findOne({ _id: attemptId, user: user.id })) ?? attempt
    }

    // Already terminal — return the recorded result (idempotent submit).
    const finished = await ExamAttempt.countDocuments({
      user: user.id,
      exam: attempt.exam,
      status: { $ne: "in_progress" },
    })
    const max = exam.settings.maxAttempts
    // 2026-11-12: examPassed too, for the marked paper. Was: .select("status")
    const enrollment = await Enrollment.findById(attempt.enrollment).select("status examPassed").lean()
    return {
      success: true,
      result: {
        status: attempt.status,
        passed: attempt.status === "passed",
        scorePercent: attempt.scorePercent ?? 0,
        pointsEarned: attempt.pointsEarned ?? 0,
        pointsTotal: attempt.pointsTotal ?? 0,
        passMarkPercent: exam.settings.passMarkPercent,
        attemptsLeft: max === 0 ? null : Math.max(0, max - finished),
        courseCompleted: enrollment?.status === "completed",
        ...(await attemptReview(attempt, exam, !!enrollment?.examPassed)),
      },
    }
  } catch (error) {
    console.error("Submit exam error:", error)
    return { success: false, error: "Failed to submit — your answers are saved, try again" }
  }
}

/**
 * The learner's latest finished attempt as a result (2026-11-12), for "Review
 * your last attempt" on the exam page: the marked paper was otherwise gone
 * once they left the result screen.
 */
export async function getLastExamResult(
  courseId: string,
  lessonId?: string | null
): Promise<{ success: true; result: ExamResult } | { success: false; error: string }> {
  try {
    const user = await initAction()
    if (!user) return { success: false, error: "Not authenticated" }

    const exam = await Exam.findOne({ ...examFilter(courseId, lessonId), status: "published" }).select("settings scope")
    if (!exam) return { success: false, error: "This course has no published exam" }
    const enrollment = await Enrollment.findOne({
      user: user.id,
      course: courseId,
      status: { $in: ["active", "completed"] },
    })
      .select("status examPassed")
      .lean()
    if (!enrollment) return { success: false, error: "You're not enrolled in this course" }

    const [last, finished] = await Promise.all([
      ExamAttempt.findOne({ user: user.id, exam: exam._id, status: { $ne: "in_progress" } })
        .sort({ createdAt: -1 })
        .lean(),
      ExamAttempt.countDocuments({ user: user.id, exam: exam._id, status: { $ne: "in_progress" } }),
    ])
    if (!last) return { success: false, error: "You haven't finished an attempt yet" }

    const max = exam.settings.maxAttempts
    return {
      success: true,
      result: {
        status: last.status,
        passed: last.status === "passed",
        scorePercent: last.scorePercent ?? 0,
        pointsEarned: last.pointsEarned ?? 0,
        pointsTotal: last.pointsTotal ?? 0,
        passMarkPercent: exam.settings.passMarkPercent,
        attemptsLeft: max === 0 ? null : Math.max(0, max - finished),
        courseCompleted: enrollment.status === "completed",
        ...(await attemptReview(last, exam, !!enrollment.examPassed)),
      },
    }
  } catch (error) {
    console.error("Last exam result error:", error)
    return { success: false, error: "Couldn't load your last attempt. Try again." }
  }
}

/* ═══════════════════ admin oversight ═══════════════════ */

export type AdminExamRow = {
  id: string
  title: string
  scope: "final" | "lesson"
  courseTitle: string
  courseId: string
  instructorName: string
  status: string
  required: boolean
  questionCount: number
  attemptCount: number
  passCount: number
}

export async function adminListExams(): Promise<AdminExamRow[]> {
  try {
    const { requireAdmin } = await import("@/lib/auth/admin")
    await connectDB()
    await requireAdmin()

    const exams = await Exam.find({})
      .sort({ updatedAt: -1 })
      .limit(100)
      .populate("course", "title examRequired")
      .populate("instructor", "firstName lastName")
      .lean()

    const counts = await ExamAttempt.aggregate([
      { $match: { status: { $ne: "in_progress" } } },
      {
        $group: {
          _id: "$exam",
          attempts: { $sum: 1 },
          passes: { $sum: { $cond: [{ $eq: ["$status", "passed"] }, 1, 0] } },
        },
      },
    ])
    const countMap = new Map(counts.map((c) => [c._id.toString(), c]))

    return exams.map((e) => {
      const course = e.course as unknown as { _id?: Types.ObjectId; title?: string; examRequired?: boolean } | null
      const instructor = e.instructor as unknown as { firstName?: string; lastName?: string } | null
      const c = countMap.get(e._id.toString())
      return {
        id: e._id.toString(),
        title: e.title,
        scope: (e.scope ?? "final") as "final" | "lesson",
        courseTitle: course?.title ?? "Course",
        courseId: course?._id?.toString() ?? "",
        instructorName: instructor
          ? `${instructor.firstName ?? ""} ${instructor.lastName ?? ""}`.trim() || "Unknown"
          : "Unknown",
        status: e.status,
        required: !!course?.examRequired,
        questionCount: e.questionCount,
        attemptCount: c?.attempts ?? 0,
        passCount: c?.passes ?? 0,
      }
    })
  } catch (error) {
    console.error("Admin list exams error:", error)
    return []
  }
}

/** Wipe a student's finished attempts for one exam so they can retake it. */
export async function adminResetExamAttempts(examId: string, userEmail: string) {
  try {
    const { requireAdmin } = await import("@/lib/auth/admin")
    await connectDB()
    await requireAdmin()
    // An object here would widen the delete to every exam's attempts for this student.
    if (typeof examId !== "string" || !OBJECT_ID.test(examId)) return { success: false, error: "Exam not found" }

    const { User } = await import("@/lib/db/models")
    const student = await User.findOne({ email: userEmail.toLowerCase().trim() }).select("_id")
    if (!student) return { success: false, error: "No user with that email" }

    const res = await ExamAttempt.deleteMany({
      exam: examId,
      user: student._id,
      status: { $in: ["failed", "expired", "submitted"] },
    })
    return { success: true, removed: res.deletedCount ?? 0 }
  } catch (error) {
    console.error("Reset attempts error:", error)
    return { success: false, error: "Failed to reset attempts" }
  }
}
