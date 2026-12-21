"use server"

import { Enrollment, Lesson } from "@/lib/db/models"
import { Types } from "mongoose"
import { getCourseAccess } from "@/lib/course-access"
import { initAction } from "./helpers"

const OBJECT_ID = /^[a-f0-9]{24}$/i

export async function vividMarkLessonComplete(p: { courseId: string; lessonId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }
    if (typeof p.lessonId !== "string" || !OBJECT_ID.test(p.lessonId)) return { success: false, error: "Lesson not found" }

    const { markLessonComplete } = await import("@/lib/actions/student")
    const result = await markLessonComplete(p.courseId, p.lessonId)
    if (!result.success) return { success: false, error: result.error ?? "Failed to mark lesson complete" }
    return { success: true, message: "Lesson marked as complete!" }
  } catch (error) {
    console.error("[Vivid] markLessonComplete error:", error)
    return { success: false, error: "Failed to mark lesson complete" }
  }
}

export async function vividMarkCourseComplete(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const { markCourseComplete } = await import("@/lib/actions/student")
    const result = await markCourseComplete(p.courseId)
    if (!result.success) return { success: false, error: result.error ?? "Failed to mark course complete" }
    if (result.requiresExam) {
      return {
        success: true,
        requiresExam: true,
        message: "All lessons are done. Pass the final exam to complete the course.",
      }
    }
    // Only packages that include a certificate get one.
    const access = await getCourseAccess(currentUser.id, p.courseId)
    const hasCertificate = access ? access.entitlements.certificate : true
    return {
      success: true,
      message: hasCertificate ? "Course completed! Your certificate is ready." : "Course completed!",
    }
  } catch (error) {
    console.error("[Vivid] markCourseComplete error:", error)
    return { success: false, error: "Failed to mark course complete" }
  }
}

export async function vividGetWatchProgress(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const { getCourseWatchProgress } = await import("@/lib/actions/watch-progress")
    const progress = await getCourseWatchProgress(p.courseId)

    const enrollment = await Enrollment.findOne({ user: currentUser.id, course: p.courseId })
      .select("progress completedLessons")
      .lean()

    return {
      success: true,
      courseId: p.courseId,
      overallProgress: enrollment?.progress || 0,
      completedLessonCount: enrollment?.completedLessons?.length || 0,
      lessonProgress: progress || [],
    }
  } catch (error) {
    console.error("[Vivid] getWatchProgress error:", error)
    return { success: false, error: "Failed to get watch progress" }
  }
}

export async function vividGetCompletedLessons(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const { getCompletedLessons } = await import("@/lib/actions/student")
    const completed = await getCompletedLessons(p.courseId)

    const lessons = await Lesson.find({ course: p.courseId, isPublished: true })
      .sort({ order: 1 })
      .select("_id title order")
      .lean()

    const completedSet = new Set(
      Array.isArray(completed) ? completed.map((id: string | Types.ObjectId) => id.toString()) : []
    )

    return {
      success: true,
      courseId: p.courseId,
      totalLessons: lessons.length,
      completedCount: completedSet.size,
      lessons: lessons.map((l, i) => ({
        id: l._id.toString(),
        title: l.title,
        order: l.order || i + 1,
        isCompleted: completedSet.has(l._id.toString()),
      })),
    }
  } catch (error) {
    console.error("[Vivid] getCompletedLessons error:", error)
    return { success: false, error: "Failed to get completed lessons" }
  }
}
