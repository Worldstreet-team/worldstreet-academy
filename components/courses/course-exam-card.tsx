"use client"
import { ClockIcon, FileBadgeIcon } from "@/components/icons"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { getStudentExamStatus } from "@/lib/actions/exams"
import { queryKeys } from "@/lib/hooks/queries/keys"

import { PackageLockNotice } from "@/components/learn/package-lock-notice"

/**
 * Exam entry card on the course detail page — renders only for enrolled
 * students of a course that has a published exam.
 */
export function CourseExamCard({ courseId }: { courseId: string }) {
  const { data: status } = useQuery({
    queryKey: queryKeys.examStatus(courseId),
    queryFn: () => getStudentExamStatus(courseId),
    staleTime: 30_000,
  })

  if (!status?.hasExam) return null

  if (status.packageLock) {
    return (
      <Card>
        <CardContent className="p-4">
          <PackageLockNotice
            compact
            title={status.title || "Course exam"}
            requiredLabel={status.packageLock.requiredLabel}
          />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className={status.examPassed ? "border-success-border" : "border-primary/25"}>
      <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${
              status.examPassed ? "bg-success-bg-subtle text-success-text" : "bg-primary/10 text-primary"
            }`}
          >
            <FileBadgeIcon  size={18} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-14 font-semibold truncate">{status.title || "Course exam"}</p>
              {status.examRequired && !status.examPassed && (
                <Badge variant="secondary" className="text-[9px]">required for certificate</Badge>
              )}
              {status.examPassed && (
                <Badge className="text-[9px] bg-success-solid hover:bg-success-solid/90">
                  passed{status.bestScorePercent != null ? ` · ${status.bestScorePercent}%` : ""}
                </Badge>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5 inline-flex items-center gap-1">
              <ClockIcon  size={11} />
              {status.questionCount} questions · {status.durationMinutes} min · pass at{" "}
              {status.passMarkPercent}%
              {!status.eligible ? ` · unlocks at 100% progress (you're at ${status.progress}%)` : ""}
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant={status.examPassed ? "outline" : "default"}
          render={<Link href={`/dashboard/courses/${courseId}/exam`} />}
        >
          {status.activeAttemptId
            ? "Resume exam"
            : status.examPassed
              ? "View exam"
              : status.eligible
                ? "Take exam"
                : "View details"}
        </Button>
      </CardContent>
    </Card>
  )
}
