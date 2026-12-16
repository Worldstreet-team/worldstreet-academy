"use client"

import * as React from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"

import { minorUsd } from "@/components/checkout/order-lines"
import { Button } from "@/components/ui/button"
import { CardShell } from "@/components/ui/system"
import { getUpgradeOptions } from "@/lib/actions/enrollments"
import type { StudentEnrollment } from "@/lib/actions/student"
import { grantsAccess } from "@/lib/dashboard-home"
import { PACKAGE_LABEL } from "@/lib/entitlements"
import { useClientNow } from "@/lib/hooks/use-now"

/**
 * The home's upgrade prompt (2026-12-15, Owen): a Basic learner can move up to
 * Standard and keep going, during the cohort and after it. The figure is the
 * server's own quote (`getUpgradeOptions`, the difference), so a place that
 * can't upgrade by paying shows nothing. "Not now" hides it until the next visit.
 * Once the five-week Basic class is over (`basicEndsAt`) it reads "Basic Class
 * Completed", and shows even when there is nothing to buy.
 */
export function UpgradeBanner({ enrollments }: { enrollments: StudentEnrollment[] }) {
  const [hidden, setHidden] = React.useState(false)
  const basic = enrollments.find((e) => e.packageKey === "basic" && e.explicitPackage && grantsAccess(e)) ?? null
  const { data: upgrade = null } = useQuery({
    queryKey: ["upgrade-options", basic?.courseId],
    queryFn: () => getUpgradeOptions(basic?.courseId ?? ""),
    enabled: basic !== null,
  })
  const now = useClientNow()
  const next = upgrade?.options[0]
  const completed = now !== null && !!basic?.basicEndsAt && now >= Date.parse(basic.basicEndsAt)
  if (hidden || !basic || (!next && !completed)) return null
  const offer = next ? `${PACKAGE_LABEL[next.key]} for ${minorUsd(next.upgradeMinor)}` : null
  return (
    <CardShell className="border border-ws-brand/30 bg-ws-brand/[0.07]">
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:gap-5">
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="text-[15px] font-semibold">
            {completed ? "Basic Class Completed" : `Keep going on ${offer}`}
          </p>
          <p className="text-[13px] text-muted-foreground">
            {completed
              ? `Your five-week Basic class in ${basic.courseTitle} has ended.${offer ? ` Upgrade to ${offer} to continue the classes.` : ""}`
              : `Your Basic plan covers the first part of ${basic.courseTitle}. Upgrade to continue the classes: you pay only the difference.`}
          </p>
        </div>
        <div className="flex items-center gap-2 sm:shrink-0">
          <Button variant="ghost" className="rounded-full" onClick={() => setHidden(true)}>
            Not now
          </Button>
          {next && (
            <Button
              variant="outline"
              className="rounded-full"
              render={<Link href={`/dashboard/checkout?courseId=${basic.courseId}&package=${next.key}`} />}
            >
              Upgrade
            </Button>
          )}
        </div>
      </div>
    </CardShell>
  )
}
