"use client"
import { SearchIcon } from "@/components/icons"

import * as React from "react"
import { Topbar } from "@/components/platform/topbar"
import { CourseCard, CourseCardSkeleton } from "@/components/platform/course-card"
import { EmptyState } from "@/components/shared/empty-state"
import { ArtBookmarks } from "@/components/shared/illustrations"
import { PageHeader } from "@/components/shared/page-header"
import { CardShell, EmptyState as RetryEmptyState } from "@/components/ui/system"
import { useBookmarks, useEnrollments, useToggleBookmark } from "@/lib/hooks/queries"
import { grantsAccess } from "@/lib/dashboard-home"


export default function BookmarksPage() {
  const [search, setSearch] = React.useState("")
  const { data: bookmarks = [], isLoading, isError, refetch } = useBookmarks()
  const toggleBookmark = useToggleBookmark()
  // 2026-11-12: a bookmarked program the learner already holds was quoted its price.
  const { data: enrollments = [] } = useEnrollments()
  const heldIds = new Set(enrollments.filter(grantsAccess).map((e) => e.courseId))

  const filteredCourses = React.useMemo(() => {
    if (!search.trim()) return bookmarks
    // 2026-11-12: trimmed — a phone keyboard's trailing space after autocomplete matched nothing.
    // const q = search.toLowerCase()
    const q = search.trim().toLowerCase()
    return bookmarks.filter(
      (c) =>
        c.courseTitle.toLowerCase().includes(q) ||
        c.instructorName.toLowerCase().includes(q)
    )
  }, [bookmarks, search])

  return (
    <>
      <Topbar title="Bookmarks" />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:px-8 md:pb-12 md:pt-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8">
          <PageHeader title="Bookmarks" subline="Courses you've saved for later." />

          {isLoading ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <CourseCardSkeleton key={i} />
              ))}
            </div>
          ) : isError ? (
            <CardShell>
              <RetryEmptyState
                title="Couldn't load this"
                description="Check your connection and try again."
                ctas={[{ label: "Try again", onClick: () => refetch() }]}
              />
            </CardShell>
          ) : bookmarks.length === 0 ? (
            <CardShell>
              <EmptyState
                art={<ArtBookmarks />}
                title="Nothing saved yet"
                description="Tap the bookmark on any course to keep it here for later."
                actionLabel="Browse programs"
                actionHref="/dashboard/courses"
              />
            </CardShell>
          ) : (
            <div className="flex flex-col gap-6">
              {/* SearchField per 04-components: pill, 16px glyph */}
              <div className="relative max-w-sm">
                <SearchIcon
                  
                  size={16}
                  className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ws-subtle" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search bookmarks…"
                  aria-label="Search bookmarks"
                  className="h-11 md:h-10 w-full rounded-full border border-border bg-card pl-11 pr-4 text-base md:text-sm text-ws-primary outline-none transition-colors duration-[var(--ws-motion-fast)] placeholder:text-ws-subtle focus:border-ws-brand focus:ring-[1.5px] focus:ring-ws-brand"
                />
              </div>

              {filteredCourses.length === 0 ? (
                <CardShell className="items-center justify-center px-6 py-12 text-center text-[14px] text-ws-muted">
                  <p>No courses match &quot;{search}&quot;</p>
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    className="mt-1 min-h-11 text-[14px] font-medium text-ws-gold hover:opacity-80"
                  >
                    Clear search
                  </button>
                </CardShell>
              ) : (
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredCourses.map((course) => (
                    <CourseCard
                      key={course.id}
                      href={`/dashboard/courses/${course.courseId}`}
                      title={course.courseTitle}
                      thumbnailUrl={course.courseThumbnail}
                      price={course.price}
                      pricing={course.pricing}
                      priceLabel={heldIds.has(course.courseId) ? "Enrolled" : undefined}
                      rating={course.rating}
                      level={course.level}
                      enrolledCount={course.enrolledCount}
                      isBookmarked
                      onToggleBookmark={() => toggleBookmark.mutate(course.courseId)}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
