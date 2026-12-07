import { ArrowLeft, InfoIcon, UsersIcon } from "@/components/icons"
import Link from "next/link"
import { notFound, redirect } from "next/navigation"

import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { fetchCourseForLearning, fetchOtherCourses, fetchProgramSlug, getCompletedLessons } from "@/lib/actions/student"
import { getUpgradeOptions, updateLastAccessed } from "@/lib/actions/enrollments"
import { getCourseRatingSummary, getUserReview } from "@/lib/actions/reviews"
import { getCourseWatchProgress } from "@/lib/actions/watch-progress"
import { getCurrentUser } from "@/lib/auth"
import { classCommunityUrl, getCourseAccess, getLearnStart, openPublishedLessonIds } from "@/lib/course-access"
import { CourseExamCard } from "@/components/courses/course-exam-card"
import { MarkCompleteButton } from "@/components/learn/mark-complete-button"
import { MessageInstructorButton } from "@/app/(platform)/dashboard/instructor/[instructorId]/message-instructor-button"
import { LessonVideoPlayer } from "@/components/learn/lesson-video-player"
import { LessonQuizCard } from "@/components/learn/lesson-quiz-card"
import { LessonSidebar } from "@/components/learn/lesson-sidebar"
import { CourseCarousel } from "@/components/learn/course-carousel"
import { MobileLessonList } from "@/components/learn/mobile-lesson-list"
import { CourseRating } from "@/components/learn/course-rating"
import { RichTextContent } from "@/components/ui/rich-text-editor"
import { FinishCourseButton } from "@/components/learn/finish-course-button"
import { CourseResources } from "@/components/learn/course-resources"
import { PackageLockNotice } from "@/components/learn/package-lock-notice"
import { PACKAGE_LABEL, PACKAGE_RANK } from "@/lib/entitlements"
import { assignedFacultyFor } from "@/lib/teaching"

/**
 * 2026-11-12: the reader's `prose` classes have no typography plugin behind
 * them, so a text lesson's lists lost their bullets and numbers and its
 * headings, quotes and code read as body text. The editor's marks, styled here.
 */
const LESSON_TEXT = [
  "[&>*:first-child]:mt-0 [&_p]:my-3 [&_p]:leading-[1.625] [&_strong]:font-semibold",
  "[&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-24 [&_h1]:font-semibold",
  "[&_h2]:mb-2 [&_h2]:mt-5 [&_h2]:text-20 [&_h2]:font-semibold",
  "[&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-16 [&_h3]:font-semibold",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1",
  "[&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-brand-solid [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.9em]",
  "[&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-4 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_hr]:my-6 [&_hr]:border-border [&_a]:text-brand-text [&_a]:underline [&_a]:underline-offset-4",
].join(" ")

export default async function LessonPage({
  params,
}: {
  params: Promise<{ courseId: string; lessonId: string }>
}) {
  const { courseId, lessonId } = await params
  const course = await fetchCourseForLearning(courseId)
  if (!course) notFound()

  // Content is gated on enrollment server-side; send non-enrolled users to the
  // course page, which forwards them to the program page to enroll.
  if (!course.hasAccess) redirect(`/dashboard/courses/${courseId}`)

  const lessons = course.lessons
  const coursePage = `/dashboard/courses/${courseId}`
  const currentUser = await getCurrentUser()
  // Course staff (admin, or the course's own instructor) have no enrollment,
  // so `getCourseAccess` reads null for them.
  const access = currentUser ? await getCourseAccess(currentUser.id, courseId) : null

  let currentLesson = lessons.find((l) => l.id === lessonId)
  if (!currentLesson) {
    // A stale or placeholder id (`/learn/first`): a learner goes to where they
    // start, or to the course page's waiting state while nothing is open yet;
    // staff previewing keep the first lesson.
    const start = access && currentUser ? await getLearnStart(currentUser.id, courseId) : null
    if (start) redirect(start.href)
    if (access || lessons.length === 0) redirect(coursePage)
    currentLesson = lessons[0]
  }
  const actualLessonId = currentLesson.id

  const currentIndex = lessons.findIndex((l) => l.id === actualLessonId)
  const prevLesson = currentIndex > 0 ? lessons[currentIndex - 1] : null
  const nextLesson = currentIndex < lessons.length - 1 ? lessons[currentIndex + 1] : null

  const [otherCourses, completedLessonIds, ratingSummary, userReview, watchProgress, communityUrl, facultyByCourse] = await Promise.all([
    fetchOtherCourses(courseId),
    getCompletedLessons(courseId),
    getCourseRatingSummary(courseId),
    currentUser ? getUserReview(currentUser.id, courseId) : Promise.resolve(null),
    getCourseWatchProgress(courseId),
    // The class community is a private group: learners only, never staff previewing.
    classCommunityUrl(access),
    assignedFacultyFor([courseId]),
  ])
  // Who teaches it: the program's assigned faculty when it has any, else its owner (lib/teaching.ts).
  const assigned = facultyByCourse.get(courseId)
  const teachers = assigned ?? [{ id: course.instructorId, name: course.instructorName, avatarUrl: course.instructorAvatarUrl }]

  // Build a map of lessonId -> watch percent
  const watchProgressMap: Record<string, number> = {}
  watchProgress.forEach((wp) => {
    watchProgressMap[wp.lessonId] = wp.percent
  })

  // Remember where the student is so "Continue learning" resumes here.
  // Fire-and-forget: the action swallows its own errors and a failure must
  // never block the lesson from rendering.
  if (currentUser && !currentLesson.locked) {
    void updateLastAccessed(currentUser.id, courseId, actualLessonId)
  }

  // 2026-11-12: plans can be upgraded now (Owen). A locked lesson points at the
  // program page's "Your plan" when this place can move up to a plan that opens
  // it; otherwise the notice keeps its support link.
  let upgradeHref: string | null = null
  const requiredPackage = currentLesson.locked ? currentLesson.requiredPackage : null
  if (access && requiredPackage) {
    const [upgrade, slug] = await Promise.all([getUpgradeOptions(courseId), fetchProgramSlug(courseId)])
    if (slug && upgrade?.options.some((o) => PACKAGE_RANK[o.key] >= PACKAGE_RANK[requiredPackage])) {
      upgradeHref = `/programs/${slug}#packages`
    }
  }

  const isLessonCompleted = completedLessonIds.includes(actualLessonId)
  // Progress is measured over the published lessons this package opens
  // (docs/go-patches-phase-3.md R3) — the same set `fetchMyEnrollments`'s
  // `openLessons` counts. Staff (no `access`) see progress over every
  // published lesson, same fallback as `fetchMyEnrollments`.
  const openLessonIds = access
    ? await openPublishedLessonIds(access)
    : new Set(lessons.filter((l) => l.isPublished).map((l) => l.id))
  const courseProgressPercent =
    openLessonIds.size > 0
      ? Math.min(100, Math.round((completedLessonIds.filter((id) => openLessonIds.has(id)).length / openLessonIds.size) * 100))
      : 0

  return (
    <div className="flex min-h-svh flex-col lg:h-svh">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-surface-elevated flex h-12 md:h-14 items-center justify-between border-b border-line-subtle px-3 md:px-4 shrink-0">
        <div className="flex items-center gap-2 md:gap-3 min-w-0">
          {/* The course page forwards a learner straight back here, so Back
              leaves for their programs; staff return to their preview. */}
          <Button
            variant="ghost"
            size="sm"
            render={<Link href={access ? "/dashboard/my-courses" : coursePage} />}
            className="shrink-0 gap-1.5 text-12 md:text-14 text-fg-muted hover:text-fg"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
          <Separator orientation="vertical" className="h-4!" />
          <span className="text-12 md:text-14 font-medium truncate text-fg">
            {course.title}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1 md:gap-2">
          {/* About, outcomes, reviews, instructor, bookmark — the program's
              overview, kept one explicit click away from the lessons. */}
          <Button
            variant="ghost"
            size="sm"
            render={<Link href={`${coursePage}?view=overview`} aria-label="Program overview" />}
            className="gap-1.5 text-12 md:text-14 text-fg-muted hover:text-fg"
          >
            <InfoIcon className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline">Overview</span>
          </Button>
          {communityUrl && (
            <Button
              variant="ghost"
              size="sm"
              render={
                <a
                  href={communityUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Your class community (opens in a new tab)"
                />
              }
              className="gap-1.5 text-12 md:text-14 text-fg-muted hover:text-fg"
            >
              <UsersIcon className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">Community</span>
            </Button>
          )}
          <span className="text-[10px] md:text-12 text-fg-muted tabular-nums">
            {currentIndex + 1}/{lessons.length} · {courseProgressPercent}%
          </span>
        </div>
        {/* Course progress — thin brand fill along the header's bottom edge */}
        <div className="absolute inset-x-0 bottom-0 h-1 bg-surface-strong">
          <div
            className="h-full bg-brand-solid transition-[width] duration-[var(--ws-duration-fast)]"
            style={{ width: `${courseProgressPercent}%` }}
          />
        </div>
      </header>

      <div className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
        {/* Main Content */}
        <div className="flex-1 flex flex-col lg:overflow-auto">
          {/* Video / Content Area */}
          <div className="shrink-0">
            {currentLesson.locked ? (
              <div className="w-full border-b border-line-subtle bg-surface-default">
                <div className="mx-auto max-w-xl px-6 py-12 md:py-16">
                  <PackageLockNotice
                    title="This lesson isn't in your plan"
                    requiredLabel={currentLesson.requiredPackage ? PACKAGE_LABEL[currentLesson.requiredPackage] : null}
                    upgradeHref={upgradeHref}
                  />
                </div>
              </div>
            ) : currentLesson.type === "video" && currentLesson.videoUrl ? (
              <LessonVideoPlayer
                src={currentLesson.videoUrl}
                courseId={courseId}
                lessonId={actualLessonId}
                currentTitle={currentLesson.title}
                nextLesson={
                  nextLesson
                    ? {
                        id: nextLesson.id,
                        title: nextLesson.title,
                        duration: nextLesson.duration,
                        type: nextLesson.type,
                      }
                    : null
                }
              />
            ) : currentLesson.type === "text" && currentLesson.content ? (
              <div className="w-full bg-card border-b">
                <div className="max-w-3xl mx-auto p-6 md:p-8">
                  <RichTextContent content={currentLesson.content} className={LESSON_TEXT} />
                </div>
              </div>
            ) : currentLesson.type === "live" ? (
              <div className="aspect-video w-full bg-surface-default dark:bg-black flex items-center justify-center">
                <div className="text-center space-y-2">
                  <div className="h-3 w-3 rounded-full bg-error-solid animate-pulse mx-auto" />
                  <p className="text-muted-foreground dark:text-white/60 text-14">
                    Live Session — Not Started
                  </p>
                </div>
              </div>
            ) : (
              // 2026-11-12: a video or text lesson whose media isn't uploaded yet
              // showed the pulsing "Live Session — Not Started" face.
              <div className="aspect-video w-full bg-surface-default dark:bg-black flex items-center justify-center px-6">
                <p className="text-center text-muted-foreground dark:text-white/60 text-14">
                  {currentLesson.type === "video"
                    ? "This lesson's video isn't ready yet. Check back soon."
                    : "This lesson's content isn't ready yet. Check back soon."}
                </p>
              </div>
            )}
          </div>

          {/* Lesson Info */}
          <div className="p-4 md:p-6 space-y-4 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-6">
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="text-12 capitalize">
                {currentLesson.type}
              </Badge>
              {/* 2026-11-12: a video under 30 s rounds to 0 minutes, and `0 && …` printed a stray "0". */}
              {/* {currentLesson.duration && ( */}
              {currentLesson.duration ? (
                <span className="text-12 text-muted-foreground">
                  {currentLesson.duration} min
                </span>
              ) : null}
              {!currentLesson.locked && (
                <div className="ml-auto">
                  <MarkCompleteButton
                    courseId={courseId}
                    lessonId={actualLessonId}
                    completed={isLessonCompleted}
                  />
                </div>
              )}
            </div>
            <h1 className="font-display text-[22px] font-semibold leading-[1.25] tracking-[-0.015em] md:text-[24px]">
              {currentLesson.title}
            </h1>
            {/* 2026-11-12: the placeholder "Lesson content goes here." reached learners. */}
            {/* <p className="text-muted-foreground text-14">
              {currentLesson.description || "Lesson content goes here."}
            </p> */}
            {currentLesson.description && (
              <p className="text-muted-foreground text-14">{currentLesson.description}</p>
            )}

            {/* Navigation */}
            <Separator />
            <div className="flex items-center justify-between gap-3">
              {prevLesson ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-w-0 max-w-[45%]"
                  render={
                    <Link
                      href={`/dashboard/courses/${courseId}/learn/${prevLesson.id}`}
                    />
                  }
                >
                  <span className="shrink-0">←</span>
                  <span className="truncate">{prevLesson.title}</span>
                </Button>
              ) : (
                <div />
              )}
              {nextLesson ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-w-0 max-w-[45%]"
                  render={
                    <Link
                      href={`/dashboard/courses/${courseId}/learn/${nextLesson.id}`}
                    />
                  }
                >
                  <span className="truncate">{nextLesson.title}</span>
                  <span className="shrink-0">→</span>
                </Button>
              ) : (
                <FinishCourseButton
                  courseId={courseId}
                  pendingLessonId={!currentLesson.locked && !isLessonCompleted ? actualLessonId : null}
                />
              )}
            </div>

            {/* Mobile Course Content (lesson list) */}
            <div className="lg:hidden">
              <Separator />
              <div className="mt-4">
                <h3 className="font-semibold text-14 mb-3">Program content</h3>
                <MobileLessonList
                  lessons={lessons}
                  courseId={courseId}
                  currentLessonId={actualLessonId}
                  nextLessonId={nextLesson?.id ?? null}
                  completedLessonIds={completedLessonIds}
                  watchProgressMap={watchProgressMap}
                />
              </div>
            </div>

            {/* Knowledge check for this lesson (renders only when one exists) */}
            {!currentLesson.locked && <LessonQuizCard courseId={courseId} lessonId={actualLessonId} />}

            {/* The program's final exam (renders only when one exists) — the
                course page, which learners no longer stop on, was its door. */}
            {access && <CourseExamCard courseId={courseId} />}

            {/* Downloadable materials for this lesson + the course */}
            <Separator />
            <CourseResources courseId={courseId} lessonId={actualLessonId} />

            {/* Instructor & Course Interaction */}
            <Separator />
            <div className="rounded-card border border-border bg-card p-4 space-y-4 dark:border-transparent">
              {/* Instructor(s) */}
              {teachers.map((teacher) => (
              <div key={teacher.id} className="flex flex-wrap items-center gap-3">
                <Avatar size="lg">
                  {teacher.avatarUrl && (
                    <AvatarImage
                      src={teacher.avatarUrl}
                      alt={teacher.name}
                    />
                  )}
                  <AvatarFallback>
                    {teacher.name
                      .split(" ")
                      .map((n) => n[0])
                      .join("")}
                  </AvatarFallback>
                </Avatar>
                {/* min-w-40: on a phone the button wraps under the name instead of squeezing it to one word a line */}
                <div className="flex-1 min-w-40">
                  <p className="font-semibold text-14">
                    {teacher.name}
                  </p>
                  <p className="text-12 text-muted-foreground">
                    Course Instructor
                  </p>
                </div>
                {course.entitlements.instructorQa ? (
                  // Outline: "Mark as complete" is the lesson's one green action (Owen, 2026-12-01).
                  <MessageInstructorButton instructorId={teacher.id} variant="outline" />
                ) : (
                  <p className="max-w-40 text-right text-[11px] leading-[1.375] text-fg-muted">
                    Instructor Q&amp;A isn&apos;t in your plan
                  </p>
                )}
              </div>
              ))}
              
              {/* Rating */}
              <div className="pt-2 border-t">
                <CourseRating
                  courseId={courseId}
                  courseTitle={course.title}
                  currentRating={ratingSummary?.average}
                  ratingCount={ratingSummary?.count}
                  review={userReview}
                  inline
                />
              </div>
            </div>

            {/* Discover more courses */}
            {otherCourses.length > 0 && (
              <>
                <Separator />
                <CourseCarousel
                  courses={otherCourses}
                  title="Discover More Courses"
                />
              </>
            )}
          </div>
        </div>

        {/* Lesson Sidebar — desktop only */}
        <LessonSidebar
          lessons={lessons}
          courseId={courseId}
          currentLessonId={actualLessonId}
          nextLessonId={nextLesson?.id ?? null}
          completedLessonIds={completedLessonIds}
          watchProgressMap={watchProgressMap}
        />
      </div>
    </div>
  )
}
