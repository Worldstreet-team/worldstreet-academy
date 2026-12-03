"use client"
import { SearchIcon } from "@/components/icons"

import * as React from "react"
import { Topbar } from "@/components/platform/topbar"
import { CourseCardSkeleton } from "@/components/platform/course-card"
import { EnrollmentCard } from "@/components/platform/enrollment-card"
import { EmptyState } from "@/components/shared/empty-state"
import { ArtCourses } from "@/components/shared/illustrations"
import { PageHeader } from "@/components/shared/page-header"
import { CardShell, Segmented } from "@/components/ui/system"
import { isFinished, isInProgress } from "@/lib/dashboard-home"
import { useEnrollments } from "@/lib/hooks/queries"

const TABS = ["All", "In Progress", "Completed"] as const
type Tab = (typeof TABS)[number]
const TAB_OPTIONS = TABS.map((tab) => ({ key: tab, label: tab }))

export default function MyProgramsPage() {
  const [activeTab, setActiveTab] = React.useState<Tab>("All")
  const [search, setSearch] = React.useState("")
  const { data: enrolledCourses = [], isLoading } = useEnrollments()

  const filteredCourses = React.useMemo(() => {
    let courses = enrolledCourses

    switch (activeTab) {
      // The home's and sidebar's definitions: active (0% included) vs completed status.
      case "In Progress":
        courses = courses.filter(isInProgress)
        break
      case "Completed":
        courses = courses.filter(isFinished)
        break
    }

    if (search.trim()) {
      // 2026-11-12: trimmed — a phone keyboard's trailing space after autocomplete matched nothing.
      // const q = search.toLowerCase()
      const q = search.trim().toLowerCase()
      courses = courses.filter(
        (c) =>
          c.courseTitle.toLowerCase().includes(q) ||
          c.instructorName.toLowerCase().includes(q) ||
          (c.packageName ?? "").toLowerCase().includes(q)
      )
    }

    return courses
  }, [activeTab, search, enrolledCourses])

  return (
    <>
      <Topbar title="My programs" />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:px-8 md:pb-12 md:pt-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8">
          <PageHeader title="My programs" subline="Everything you're enrolled in, in one place." />

          {isLoading ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <CourseCardSkeleton key={i} />
              ))}
            </div>
          ) : enrolledCourses.length === 0 ? (
            <CardShell>
              <EmptyState
                art={<ArtCourses />}
                title="You're not enrolled in anything yet"
                description="Pick a program and it'll show up here with your progress."
                actionLabel="Browse programs"
                actionHref="/dashboard/courses"
              />
            </CardShell>
          ) : (
            <div className="flex flex-col gap-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <Segmented options={TAB_OPTIONS} value={activeTab} onChange={setActiveTab} className="w-fit" />

                <div className="relative sm:w-72">
                  <SearchIcon
                    size={16}
                    className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ws-subtle"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search your programs…"
                    aria-label="Search your programs"
                    className="h-11 w-full rounded-full border border-border bg-card pl-11 pr-4 text-base text-ws-primary outline-none transition-colors duration-[var(--ws-motion-fast)] placeholder:text-ws-subtle focus:border-ws-brand focus:ring-[1.5px] focus:ring-ws-brand md:h-10 md:text-sm"
                  />
                </div>
              </div>

              {filteredCourses.length === 0 ? (
                <CardShell className="items-center justify-center px-6 py-12 text-center text-[14px] text-ws-muted">
                  <p>
                    {search.trim()
                      ? `No programs match "${search}"`
                      : `No ${activeTab.toLowerCase()} programs`}
                  </p>
                  <button
                    type="button"
                    onClick={() => (search.trim() ? setSearch("") : setActiveTab("All"))}
                    className="mt-1 min-h-11 text-[14px] font-medium text-ws-gold hover:opacity-80"
                  >
                    {search.trim() ? "Clear search" : "Show all programs"}
                  </button>
                </CardShell>
              ) : (
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredCourses.map((course) => (
                    <EnrollmentCard key={course.id} enrollment={course} />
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
