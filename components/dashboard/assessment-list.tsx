"use client"
import { ChevronRightIcon } from "@/components/icons"

import Link from "next/link"

import { ASSESSMENT_STATUS, assessmentKindLabel } from "@/components/dashboard/assignments-tile"
import { TILE_ROW, TILE_ROWS } from "@/components/dashboard/tile-bits"
import { CardShell, EmptyState, SkeletonRows } from "@/components/ui/system"
import { assessmentAction, assessmentKindOf, assessmentMeta, type AssessmentKind } from "@/lib/dashboard-home"
import { useMyAssessments } from "@/lib/hooks/queries"
import { cn } from "@/lib/utils"

const EMPTY: Record<AssessmentKind, { title: string; body: string }> = {
  assessments: {
    title: "No assessments right now",
    body: "Knowledge checks and final exams your plan includes appear here.",
  },
  assignments: {
    title: "Nothing to hand in right now",
    body: "Practical assignments your plan includes appear here.",
  },
}

/** The one list behind /dashboard/assessments (finals and knowledge checks) and /dashboard/assignments (practical work). */
export function AssessmentList({ kind }: { kind: AssessmentKind }) {
  const { data = [], isLoading, isError, refetch } = useMyAssessments()
  const assessments = data.filter((a) => assessmentKindOf(a) === kind)

  if (isLoading) {
    return (
      <CardShell>
        <SkeletonRows rows={3} label="Loading" />
      </CardShell>
    )
  }
  if (isError) {
    return (
      <CardShell>
        <EmptyState
          title="Couldn't load this"
          description="Check your connection and try again."
          ctas={[{ label: "Try again", onClick: () => refetch() }]}
        />
      </CardShell>
    )
  }
  if (assessments.length === 0) {
    return (
      <CardShell>
        <EmptyState title={EMPTY[kind].title} description={EMPTY[kind].body} />
      </CardShell>
    )
  }

  return (
    <CardShell>
      <ul className={TILE_ROWS}>
        {assessments.map((a) => {
          const meta = assessmentMeta(a)
          const action = assessmentAction(a)
          return (
            <li key={`${a.scope}-${a.id}`}>
              <Link href={a.href} className={cn(TILE_ROW, "py-4")}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-ws-primary">{a.title}</span>
                  <span className="block truncate text-[12px] text-ws-muted">
                    {assessmentKindLabel(a)} · {a.courseTitle}
                  </span>
                  {meta && <span className="block truncate text-[12px] tabular-nums text-ws-muted">{meta}</span>}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                    ASSESSMENT_STATUS[a.status].className
                  )}
                >
                  {ASSESSMENT_STATUS[a.status].label}
                </span>
                {action && (
                  <span className="shrink-0 text-[12.5px] font-medium text-ws-primary max-sm:hidden">{action}</span>
                )}
                <ChevronRightIcon size={14} className="shrink-0 text-ws-subtle" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
    </CardShell>
  )
}
