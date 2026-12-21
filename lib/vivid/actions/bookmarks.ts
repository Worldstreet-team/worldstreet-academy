"use server"

import { initAction, type Doc } from "./helpers"

const OBJECT_ID = /^[a-f0-9]{24}$/i

export async function vividToggleBookmark(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const { toggleCourseBookmark } = await import("@/lib/actions/student")
    const result = await toggleCourseBookmark(p.courseId)
    return {
      success: true,
      isBookmarked: result.isBookmarked,
      message: result.isBookmarked ? "Course bookmarked!" : "Bookmark removed.",
    }
  } catch (error) {
    console.error("[Vivid] toggleBookmark error:", error)
    return { success: false, error: "Failed to toggle bookmark" }
  }
}

export async function vividGetBookmarks() {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, bookmarks: [], error: "Not authenticated" }

    const { fetchMyBookmarks } = await import("@/lib/actions/student")
    const bookmarks = await fetchMyBookmarks()

    return {
      success: true,
      bookmarks: Array.isArray(bookmarks) ? bookmarks.map((b: Doc) => ({
        id: b._id?.toString() || b.id,
        courseId: b.course?._id?.toString() || b.courseId,
        courseTitle: b.course?.title || b.title || "Unknown",
        thumbnailUrl: b.course?.thumbnailUrl || b.thumbnailUrl,
        instructorName: b.course?.instructor
          ? `${b.course.instructor.firstName || ""} ${b.course.instructor.lastName || ""}`.trim()
          : b.instructorName || "",
        level: b.course?.level || b.level,
        rating: b.course?.rating?.average || b.rating || 0,
      })) : [],
    }
  } catch (error) {
    console.error("[Vivid] getBookmarks error:", error)
    return { success: false, bookmarks: [], error: "Failed to get bookmarks" }
  }
}
