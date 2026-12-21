"use server"

import { Course, Enrollment, Lesson } from "@/lib/db/models"
import { Types } from "mongoose"
import { ON_SALE_FILTER, isOnSale, sellsPackages } from "@/lib/entitlements"
import { courseKindOf } from "@/lib/course-kind"
import { OPEN_KINDS_FILTER, kindIsOpen } from "@/lib/marketplace"
import { courseCredit } from "@/lib/faculty"
import { initAction, type Doc } from "./helpers"

const OBJECT_ID = /^[a-f0-9]{24}$/i

export async function vividSearchCourses(p: {
  search?: string
  level?: string
  category?: string
  sortBy?: string
  limit?: number
}) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, courses: [], error: "Not authenticated" }

    // Only courses on sale: no course is free (isOnSale).
    const query: Doc = { status: "published", ...ON_SALE_FILTER, ...OPEN_KINDS_FILTER }
    // Escaped and capped: a "(" used to throw, and a long string is a ReDoS risk.
    const search = typeof p.search === "string" ? p.search.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : ""
    if (search) query.$or = [
      { title: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
      { tags: { $regex: search, $options: "i" } },
    ]
    if (p.level) query.level = p.level
    if (p.category) query.category = p.category

    let sort: Doc = { enrolledCount: -1 }
    if (p.sortBy === "newest") sort = { createdAt: -1 }
    else if (p.sortBy === "rating") sort = { "rating.average": -1 }
    else if (p.sortBy === "price-low") sort = { price: 1 }
    else if (p.sortBy === "price-high") sort = { price: -1 }

    const courses = await Course.find(query)
      .populate("instructor", "firstName lastName avatarUrl role")
      .sort(sort)
      .limit(Math.min(Math.max(Math.trunc(Number(p.limit)) || 8, 1), 50))
      .lean()

    return {
      success: true,
      courses: courses.map((c) => ({
        id: c._id.toString(),
        title: c.title,
        slug: c.slug,
        shortDescription: c.shortDescription,
        thumbnailUrl: c.thumbnailUrl,
        level: c.level,
        pricing: c.pricing,
        price: c.price,
        enrolledCount: c.enrolledCount,
        rating: c.rating?.average || 0,
        totalLessons: c.totalLessons,
        // The Academy's faculty for an Academy course, never the account that owns it (creditsAcademy).
        instructorName: courseCredit(courseKindOf(c), c.instructor as Doc).name,
        instructorAvatar: courseCredit(courseKindOf(c), c.instructor as Doc).avatarUrl,
      })),
    }
  } catch (error) {
    console.error("[Vivid] searchCourses error:", error)
    return { success: false, courses: [], error: "Failed to search courses" }
  }
}

export async function vividGetCourseDetails(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const course = await Course.findById(p.courseId)
      .populate("instructor", "firstName lastName avatarUrl bio role")
      .lean()

    if (!course) return { success: false, error: "Course not found" }

    const enrollment = await Enrollment.findOne({
      user: currentUser.id,
      course: course._id,
    }).lean()
    // A draft or closed course shows only to someone who holds it (the product-file rule); the rest is the public catalogue.
    if (course.status !== "published" && !enrollment) return { success: false, error: "Course not found" }

    const lessonCount = await Lesson.countDocuments({ course: course._id, isPublished: true })

    const firstLesson = await Lesson.findOne({ course: course._id, isPublished: true })
      .sort({ order: 1 })
      .select("_id")
      .lean()

    return {
      success: true,
      course: {
        id: course._id.toString(),
        title: course.title,
        slug: course.slug,
        shortDescription: course.shortDescription,
        description: course.description,
        thumbnailUrl: course.thumbnailUrl,
        level: course.level,
        pricing: course.pricing,
        price: course.price,
        enrolledCount: course.enrolledCount,
        rating: course.rating?.average || 0,
        ratingCount: course.rating?.count || 0,
        totalLessons: lessonCount,
        totalDuration: course.totalDuration,
        whatYouWillLearn: course.whatYouWillLearn,
        requirements: course.requirements,
        category: course.category,
        instructorName: courseCredit(courseKindOf(course), course.instructor as Doc).name,
        instructorAvatar: courseCredit(courseKindOf(course), course.instructor as Doc).avatarUrl,
        isEnrolled: !!enrollment,
        enrollmentStatus: enrollment?.status,
        enrollmentProgress: enrollment?.progress || 0,
        firstLessonId: firstLesson?._id?.toString(),
      },
    }
  } catch (error) {
    console.error("[Vivid] getCourseDetails error:", error)
    return { success: false, error: "Failed to get course details" }
  }
}

export async function vividGetCourseLessons(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const lessons = await Lesson.find({ course: p.courseId, isPublished: true })
      .sort({ order: 1 })
      .select("_id title order videoDuration")
      .lean()

    const enrollment = await Enrollment.findOne({ user: currentUser.id, course: p.courseId })
      .select("completedLessons")
      .lean()

    const completedIds = new Set((enrollment?.completedLessons || []).map((id: Types.ObjectId) => id.toString()))

    return {
      success: true,
      courseId: p.courseId,
      lessons: lessons.map((l, i) => ({
        id: l._id.toString(),
        title: l.title,
        order: l.order || i + 1,
        duration: l.videoDuration,
        isCompleted: completedIds.has(l._id.toString()),
      })),
    }
  } catch (error) {
    console.error("[Vivid] getCourseLessons error:", error)
    return { success: false, error: "Failed to get lessons" }
  }
}

export async function vividGetUserEnrollments(p: { status?: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, enrollments: [], error: "Not authenticated" }

    const query: Doc = { user: currentUser.id }
    if (p.status && p.status !== "all") query.status = p.status

    const enrollments = await Enrollment.find(query)
      .populate({ path: "course", populate: { path: "instructor", select: "firstName lastName role" } })
      .sort({ lastAccessedAt: -1 })
      .limit(10)
      .lean()

    return {
      success: true,
      enrollments: enrollments.map((e) => {
        const course = e.course as Doc
        return {
          id: e._id.toString(),
          courseId: course?._id?.toString(),
          courseTitle: course?.title || "Unknown",
          courseThumbnail: course?.thumbnailUrl,
          instructorName: course?.instructor ? courseCredit(courseKindOf(course), course.instructor).name : "Unknown",
          progress: e.progress,
          completedLessons: e.completedLessons?.length || 0,
          totalLessons: course?.totalLessons || 0,
          status: e.status,
          lastAccessedAt: e.lastAccessedAt?.toISOString(),
        }
      }),
    }
  } catch (error) {
    console.error("[Vivid] getUserEnrollments error:", error)
    return { success: false, enrollments: [], error: "Failed to get enrollments" }
  }
}

export async function vividEnrollInCourse(p: { courseId: string }) {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Not authenticated" }
    if (typeof p.courseId !== "string" || !OBJECT_ID.test(p.courseId)) return { success: false, error: "Course not found" }

    const course = await Course.findById(p.courseId).lean()
    if (!course) return { success: false, error: "Course not found" }

    const existing = await Enrollment.findOne({ user: currentUser.id, course: course._id })
    if (existing) return { success: true, already: true, message: "Already enrolled" }

    // No course is free (isOnSale): one that isn't on sale can't be bought.
    if (!isOnSale(course)) return { success: false, error: "This course isn't on sale." }
    if (!kindIsOpen(course.kind)) return { success: false, error: "The marketplace opens soon." }
    const packaged = sellsPackages(course)

    // Every course goes through the real checkout: the wallet debit happens
    // server-side there and the student picks their own package. Vivid never
    // chooses a tier or marks a course as purchased itself.
    return {
      success: true,
      needsCheckout: true,
      checkoutUrl: `/dashboard/checkout?courseId=${course._id}`,
      price: course.price,
      message: packaged
        ? `This program comes in plans from $${course.price}. Opening checkout so you can choose one.`
        : `This course costs $${course.price}. Redirecting to checkout.`,
    }
  } catch (error) {
    console.error("[Vivid] enrollInCourse error:", error)
    return { success: false, error: "Failed to enroll" }
  }
}
