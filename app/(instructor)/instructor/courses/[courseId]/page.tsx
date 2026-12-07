import { ArrowLeft, ClipboardCheck, FileQuestion, Pencil } from "@/components/icons"
import { notFound } from "next/navigation"
import Link from "next/link"
import Image from "next/image"
import { Button } from "@/components/ui/button"
import { levelChipStyle } from "@/components/shared/level-badge"
import { Topbar } from "@/components/platform/topbar"
import { PageHeader } from "@/components/shared/page-header"
import { EmptyState } from "@/components/shared/empty-state"
import { ArtCourses } from "@/components/shared/illustrations"

import { fetchCourseForEdit, fetchCourseLessons } from "@/lib/actions/instructor"
import { ResourceManager } from "@/components/instructor/resource-manager"
import { DeleteCourseButton } from "@/components/instructor/delete-course-dialog"
import { getCachedUser } from "@/lib/auth/cached"
import { COURSE_KIND_LABEL } from "@/lib/course-kind"
import { CourseLessonsView } from "@/components/instructor/course-lessons-view"

export default async function InstructorCourseInfoPage({
  params,
}: {
  params: Promise<{ courseId: string }>
}) {
  const { courseId } = await params
  const [data, viewer] = await Promise.all([fetchCourseForEdit(courseId), getCachedUser()])

  if (!data) {
    // An assigned tutor manages the program's lessons, not the program itself
    // (lib/teaching.ts): show them those, never a dead end (a redirect here
    // crashes the client router — see CourseLessonsView).
    const lessons = await fetchCourseLessons(courseId)
    if (lessons) return <CourseLessonsView courseId={courseId} data={lessons} />
    notFound()
  }
  // Approved marketplace sellers (no faculty role) get no exam or assignment tools.
  const seller = viewer?.role === "USER"

  const { course, lessons } = data

  // Calculate duration from lessons (videoDuration in seconds)
  const totalSeconds = lessons.reduce((sum, l) => sum + (l.duration || 0), 0)
  const totalHours = Math.floor(totalSeconds / 3600)
  const totalMins = Math.floor((totalSeconds % 3600) / 60)
  const secs = totalSeconds % 60
  const durationLabel = totalHours > 0
    ? `${totalHours}h ${totalMins}m`
    : totalMins > 0
      ? `${totalMins}m${secs > 0 ? ` ${secs}s` : ""}`
      : `${secs}s`

  const statusChip = {
    draft: { label: "Draft", className: "bg-surface-strong text-fg-muted" },
    published: { label: "Published", className: "bg-success-bg-subtle text-success-text" },
    suspended: { label: "Suspended", className: "bg-warning-bg-subtle text-warning-text" },
    closed: { label: "Closed", className: "bg-surface-hover text-fg-muted" },
    archived: { label: "Archived", className: "bg-surface-hover text-fg-muted" },
  }[course.status]

  return (
    <>
      <Topbar
        title="Course Info"
        variant="instructor"
        breadcrumbOverrides={{ [courseId]: course.title }}
      />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
          {/* Back + edit */}
          <div className="flex items-center justify-between">
            <Link
              href="/instructor/courses"
              className="inline-flex h-10 items-center gap-1.5 text-[13px] font-medium text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:text-fg"
            >
              <ArrowLeft size={14} strokeWidth={2} />
              Back to Courses
            </Link>
            <Button
              render={<Link href={`/instructor/courses/${course.id}/edit`} />}
              className="bg-brand-solid text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:bg-brand-solid hover:opacity-90"
            >
              <Pencil size={16} strokeWidth={2} />
              Edit Course
            </Button>
          </div>

          {/* Hero — large thumbnail */}
          <div className="relative aspect-[21/9] w-full overflow-hidden rounded-lg bg-surface-hover">
            {course.thumbnailUrl ? (
              <Image
                src={course.thumbnailUrl}
                alt={course.title}
                fill
                className="object-cover"
                sizes="100vw"
                priority
              />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-fg-muted">Course Thumbnail</span>
              </div>
            )}
          </div>

          {/* Title + badges */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-12 font-semibold ${statusChip.className}`}
              >
                {statusChip.label}
              </span>
              <span
                className="rounded-sm px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={levelChipStyle(course.level)}
              >
                {course.level}
              </span>
              <span className="rounded-full bg-surface-strong px-2.5 py-0.5 text-12 font-semibold tabular-nums text-brand-text">
                {course.pricing === "free" ? "Free" : `$${course.price}`}
              </span>
            </div>
            <PageHeader
              title={course.title}
              subline={`${lessons.length} ${lessons.length === 1 ? "lesson" : "lessons"} · ${durationLabel}`}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {/* Main content */}
            <div className="space-y-6 lg:col-span-2">
              {/* Description */}
              <div className="space-y-2">
                <h2 className="text-16 font-semibold text-fg">About this course</h2>
                <p className="text-14 leading-[1.625] text-fg-muted">
                  {course.description}
                </p>
              </div>

              <div className="h-px bg-line-subtle" />

              {/* Curriculum */}
              <div>
                <h2 className="mb-4 text-16 font-semibold text-fg">
                  Curriculum
                  <span className="ml-2 text-14 font-normal text-fg-muted">
                    {lessons.length} {lessons.length === 1 ? "lesson" : "lessons"}
                  </span>
                </h2>
                {lessons.length > 0 ? (
                  <div className="space-y-2">
                    {lessons.map((lesson, index) => (
                      <div
                        key={lesson.id}
                        className="flex items-center justify-between rounded-md border border-line-subtle bg-surface-elevated p-3 transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover"
                      >
                        <div className="flex items-center gap-3">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-hover text-12 font-medium tabular-nums text-fg-muted">
                            {index + 1}
                          </span>
                          <div>
                            <p className="text-14 font-medium text-fg">{lesson.title}</p>
                            <p className="text-[11px] tabular-nums text-fg-muted">
                              {lesson.type === "video"
                                ? `Video · ${lesson.duration ? `${Math.floor(lesson.duration / 60)}:${String(lesson.duration % 60).padStart(2, '0')}` : '--:--'}`
                                : lesson.type === "live"
                                  ? "Live Session"
                                  : `Reading · ${lesson.duration ? `${Math.floor(lesson.duration / 60)}:${String(lesson.duration % 60).padStart(2, '0')}` : '--:--'}`}
                            </p>
                          </div>
                        </div>
                        {lesson.isFree && (
                          <span className="rounded-full bg-surface-strong px-2 py-0.5 text-[10px] font-medium text-fg-muted">
                            Free Preview
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-line-subtle bg-surface-elevated">
                    <EmptyState
                      art={<ArtCourses />}
                      title="No lessons yet"
                      description="Build your curriculum by adding the first lesson."
                      actionLabel="Add Lessons"
                      actionHref={`/instructor/courses/${course.id}/lessons`}
                    />
                  </div>
                )}
              </div>

              <div className="h-px bg-line-subtle" />

              {/* Downloadable materials — Course Materials' "Manage" lands here */}
              <div id="materials" className="scroll-mt-24">
                <ResourceManager courseId={course.id} />
              </div>
            </div>

            {/* Sidebar — stats & actions */}
            <div className="lg:col-span-1">
              <div className="space-y-5 rounded-lg border border-line-subtle bg-surface-elevated p-5">
                {/* Quick stats */}
                <div className="flex items-center justify-around text-center">
                  <div>
                    <p className="font-display text-24 font-semibold tabular-nums text-fg">
                      {lessons.length}
                    </p>
                    <p className="text-[11px] text-fg-muted">Lessons</p>
                  </div>
                  <div className="h-10 w-px bg-line-subtle" />
                  <div>
                    <p className="font-display text-24 font-semibold tabular-nums text-fg">
                      {durationLabel}
                    </p>
                    <p className="text-[11px] text-fg-muted">Duration</p>
                  </div>
                </div>

                <div className="h-px bg-line-subtle" />

                {/* Course details */}
                <div className="space-y-3 text-14">
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Level</span>
                    <span className="font-medium capitalize text-fg">{course.level}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Price</span>
                    <span className="font-medium tabular-nums text-fg">
                      {course.pricing === "free" ? "Free" : `$${course.price}`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Status</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${statusChip.className}`}
                    >
                      {course.status}
                    </span>
                  </div>
                  {course.category && (
                    <div className="flex justify-between">
                      <span className="text-fg-muted">Category</span>
                      <span className="font-medium text-fg">{course.category}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-fg-muted">Type</span>
                    <span className="font-medium text-fg">{COURSE_KIND_LABEL[course.kind]}</span>
                  </div>
                  {course.review.status !== "none" && (
                    <div className="flex justify-between">
                      <span className="text-fg-muted">Review</span>
                      <span className="font-medium text-fg">
                        {course.review.status === "pending"
                          ? "In review"
                          : course.review.status === "changes_requested"
                            ? "Changes requested"
                            : "Approved"}
                      </span>
                    </div>
                  )}
                </div>

                <div className="h-px bg-line-subtle" />

                {/* Actions */}
                <div className="space-y-2">
                  <Button
                    className="w-full bg-brand-solid text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:bg-brand-solid hover:opacity-90"
                    render={<Link href={`/instructor/courses/${course.id}/edit`} />}
                  >
                    <Pencil size={16} strokeWidth={2} />
                    Edit Course
                  </Button>
                  {!seller && (
                    <>
                      <Button
                        variant="outline"
                        className="w-full"
                        render={<Link href={`/instructor/courses/${course.id}/exam`} />}
                      >
                        <FileQuestion size={16} strokeWidth={2} />
                        Exam (CBT)
                      </Button>
                      <Button
                        variant="outline"
                        className="w-full"
                        render={<Link href={`/instructor/courses/${course.id}/assignments`} />}
                      >
                        <ClipboardCheck size={16} strokeWidth={2} />
                        Assignments
                      </Button>
                    </>
                  )}
                  {/* Type-to-confirm dialog; the deleteCourse action is unchanged */}
                  <DeleteCourseButton courseId={course.id} courseTitle={course.title} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
