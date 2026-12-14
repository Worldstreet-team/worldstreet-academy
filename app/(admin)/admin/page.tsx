"use client"
import { BookOpen, CircleDollarSign, Inbox, Users } from "@/components/icons"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Skeleton } from "@/components/ui/skeleton"
import { PageHeader } from "@/components/shared/page-header"
import { StatTile } from "@/components/shared/stat-tile"

import { getAdminOverview } from "@/lib/actions/admin-overview"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { money, formatDateTime, StatusBadge } from "@/components/admin/shared"

export default function AdminOverviewPage() {
  // 2026-11-12: isSuccess too, for a load that answered null. Was: const { data, isLoading } = useQuery({
  const { data, isLoading, isSuccess } = useQuery({
    queryKey: queryKeys.adminOverview,
    queryFn: () => getAdminOverview(),
  })

  return (
    <>
      <Topbar variant="admin" title="Admin" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
          <PageHeader
            title="Platform overview"
            subline={
              data && !data.showMoney
                ? "Users, classes and instructor pipeline at a glance."
                : "Users, money and instructor pipeline at a glance."
            }
          />

          {/* 2026-11-12: six tiles (revenue split by channel) sit in three columns. */}
          {/* 2026-11-12: a failed load (the action returns null) kept the skeleton up forever. */}
          {isSuccess && !data ? (
            <p className="rounded-lg border border-ws-hairline bg-ws-surface p-4 text-sm text-ws-danger">
              Couldn&apos;t load the overview. Reload the page to try again.
            </p>
          ) : isLoading || !data ? (
            // <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            //   {Array.from({ length: 8 }).map((_, i) => (
            // 2026-11-12: one column on a phone; two cut the revenue figures to "$1484...." Was:
            // <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-lg" />
              ))}
            </div>
          ) : (
            <>
              {/* <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"> */}
              {/* 2026-11-12: one column on a phone, where two cut the revenue figures to "$1484....". Was:
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3"> */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <StatTile
                  label="Users"
                  value={data.totals.users.toLocaleString()}
                  context={`${data.totals.instructors} instructors`}
                  icon={<Users size={20} strokeWidth={2} />}
                />
                <StatTile
                  label="Pending applications"
                  value={data.totals.pendingApplications.toLocaleString()}
                  context={`30d: ${data.funnel.submitted30d} in · ${data.funnel.approved30d} approved · ${data.funnel.rejected30d} rejected${
                    data.funnel.approvalRatePct != null ? ` · ${data.funnel.approvalRatePct}% approved` : ""
                  }`}
                  icon={<Inbox size={20} strokeWidth={2} />}
                />
                <StatTile
                  label="Published courses"
                  value={data.totals.publishedCourses.toLocaleString()}
                  context={`${data.totals.activeEnrollments.toLocaleString()} active enrollments`}
                  icon={<BookOpen size={20} strokeWidth={2} />}
                />
                {/* 2026-11-12 (Owen): wallet payments and payments recorded outside the platform
                    apart, with the total kept. Instructor earnings come from wallet sales only. */}
                {/* 2026-12-14 (Owen): money is the super admin's; a regular admin sees headcounts below. */}
                {data.showMoney && (
                  <>
                {/* <StatTile
                  label="Gross revenue"
                  value={money(data.totals.grossRevenueMinor)}
                  context={`${money(data.totals.pendingEarningsMinor)} pending · ${money(data.totals.clearedEarningsMinor)} cleared to instructors`}
                  icon={<CircleDollarSign size={20} strokeWidth={2} />}
                  tone="gold"
                /> */}
                <StatTile
                  label="Through WorldStreet"
                  value={money(data.totals.worldStreetRevenueMinor)}
                  context={`${money(data.totals.pendingEarningsMinor)} pending · ${money(data.totals.clearedEarningsMinor)} cleared to instructors`}
                  icon={<CircleDollarSign size={20} strokeWidth={2} />}
                  tone="gold"
                />
                <StatTile
                  label="Recorded outside"
                  value={money(data.totals.outsideRevenueMinor)}
                  context="Paid outside the platform, recorded by an admin"
                  icon={<CircleDollarSign size={20} strokeWidth={2} />}
                />
                <StatTile
                  label="Gross revenue"
                  value={money(data.totals.grossRevenueMinor)}
                  context="Both together"
                  icon={<CircleDollarSign size={20} strokeWidth={2} />}
                />
                  </>
                )}
              </div>

              {/* 2026-12-14 (Owen): how many people each class and each live session has. */}
              <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-2 gap-4">
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-ws-primary">Learners per class</h2>
                    <Link
                      href="/admin/courses"
                      className="text-xs font-medium text-ws-muted transition-colors hover:text-ws-primary"
                    >
                      View all
                    </Link>
                  </div>
                  {data.learnersByProgram.length === 0 ? (
                    <p className="text-xs text-ws-muted py-6 text-center">No learners yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {data.learnersByProgram.map((c) => (
                        <Link
                          key={c.id}
                          href={`/admin/enrollments?course=${c.id}`}
                          className="flex items-center justify-between gap-3 rounded-sm px-2 py-2 transition-colors hover:bg-ws-raised"
                        >
                          <span className="min-w-0 truncate text-xs font-medium text-ws-primary">{c.title}</span>
                          <span className="shrink-0 text-xs tabular-nums text-ws-muted">
                            {c.learners.toLocaleString()} {c.learners === 1 ? "learner" : "learners"}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4">
                  <h2 className="mb-3 text-sm font-semibold text-ws-primary">Recent live sessions</h2>
                  {data.recentSessions.length === 0 ? (
                    <p className="text-xs text-ws-muted py-6 text-center">No live sessions yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {data.recentSessions.map((s) => (
                        <div key={s.id} className="flex items-center justify-between gap-3 rounded-sm px-2 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-ws-primary">{s.title}</p>
                            <p className="text-[10px] text-ws-muted">
                              {s.live ? "Live now" : s.startedAt ? formatDateTime(s.startedAt) : "—"}
                            </p>
                          </div>
                          <span className="shrink-0 text-xs tabular-nums text-ws-muted">
                            {s.people.toLocaleString()} joined
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 14-day revenue */}
              {data.showMoney && (
              <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4">
                {/* 2026-11-12: the total split by channel; each bar stacks WorldStreet (gold) under outside (grey). */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-3">
                  <h2 className="text-sm font-semibold text-ws-primary">Revenue — last 14 days</h2>
                  {/* <span className="text-xs tabular-nums text-ws-muted">
                    {money(data.revenueByDay.reduce((s, d) => s + d.minor, 0))} total
                  </span> */}
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-ws-muted">
                    <span>{money(data.revenueByDay.reduce((s, d) => s + d.minor, 0))} total</span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-ws-brand" aria-hidden />
                      {money(data.revenueByDay.reduce((s, d) => s + d.worldStreetMinor, 0))} through WorldStreet
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-ws-subtle" aria-hidden />
                      {money(data.revenueByDay.reduce((s, d) => s + d.outsideMinor, 0))} recorded outside
                    </span>
                  </span>
                </div>
                {(() => {
                  const max = Math.max(...data.revenueByDay.map((d) => d.minor), 1)
                  return (
                    <div className="flex items-end gap-1.5 h-24">
                      {data.revenueByDay.map((d) => (
                        // 2026-11-12: h-full + justify-end give the bar's % height something to resolve
                        // against; without them every bar was 0px tall and the chart looked empty. Was:
                        // <div key={d.date} className="flex-1 flex flex-col items-center gap-1 group/bar">
                        <div key={d.date} className="flex-1 h-full flex flex-col items-center justify-end gap-1 group/bar">
                          <span className="text-[8px] tabular-nums text-ws-muted opacity-0 group-hover/bar:opacity-100 transition-opacity">
                            {d.minor > 0 ? money(d.minor) : ""}
                          </span>
                          {/* <div
                            className={`w-full rounded-t-md transition-colors ${
                              d.minor > 0 ? "bg-ws-brand" : "bg-ws-track"
                            }`}
                            style={{ height: `${Math.max(3, (d.minor / max) * 100)}%` }}
                          /> */}
                          <div
                            className={`flex w-full flex-col overflow-hidden rounded-t-md ${d.minor > 0 ? "" : "bg-ws-track"}`}
                            style={{ height: `${Math.max(3, (d.minor / max) * 100)}%` }}
                            title={
                              d.minor > 0
                                ? `${money(d.worldStreetMinor)} through WorldStreet · ${money(d.outsideMinor)} recorded outside`
                                : undefined
                            }
                          >
                            {d.outsideMinor > 0 && (
                              <div className="w-full bg-ws-subtle" style={{ flexGrow: d.outsideMinor, flexBasis: 0 }} />
                            )}
                            {d.worldStreetMinor > 0 && (
                              <div className="w-full bg-ws-brand" style={{ flexGrow: d.worldStreetMinor, flexBasis: 0 }} />
                            )}
                          </div>
                          <span className="text-[8px] tabular-nums text-ws-subtle">
                            {new Date(d.date + "T00:00:00").toLocaleDateString("en-US", { day: "numeric" })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>
              )}

              {/* 2026-11-12: minmax(0,1fr) tracks; a long payment reference widened the track past a
                  phone's edge, hiding the status badges and times. Was:
              <div className="grid lg:grid-cols-2 gap-4"> */}
              <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-2 gap-4">
                {/* Recent applications */}
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-ws-primary">Recent applications</h2>
                    <Link
                      href="/admin/applications"
                      className="text-xs font-medium text-ws-muted transition-colors hover:text-ws-primary"
                    >
                      View all
                    </Link>
                  </div>
                  {data.recentApplications.length === 0 ? (
                    <p className="text-xs text-ws-muted py-6 text-center">
                      No applications yet.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {data.recentApplications.map((a) => (
                        <Link
                          key={a.id}
                          href={`/admin/applications/${a.id}`}
                          className="flex items-center gap-3 rounded-sm px-2 py-2 transition-colors hover:bg-ws-raised"
                        >
                          <Avatar className="h-7 w-7">
                            {a.applicantAvatar && <AvatarImage src={a.applicantAvatar} />}
                            <AvatarFallback className="text-[10px] bg-ws-chip text-ws-primary">
                              {a.applicantName[0]?.toUpperCase() ?? "?"}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium truncate text-ws-primary">{a.applicantName}</p>
                            <p className="text-[11px] text-ws-muted truncate">
                              {a.headline}
                            </p>
                          </div>
                          <StatusBadge status={a.status} />
                        </Link>
                      ))}
                    </div>
                  )}
                </div>

                {/* Recent payment events */}
                {data.showMoney && (
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-sm font-semibold text-ws-primary">Recent payment events</h2>
                    <Link
                      href="/admin/payments"
                      className="text-xs font-medium text-ws-muted transition-colors hover:text-ws-primary"
                    >
                      View all
                    </Link>
                  </div>
                  {data.recentPaymentEvents.length === 0 ? (
                    <p className="text-xs text-ws-muted py-6 text-center">
                      No payment events yet.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {data.recentPaymentEvents.map((e) => (
                        <div
                          key={e.id}
                          className="flex items-center justify-between gap-3 rounded-sm px-2 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium truncate capitalize text-ws-primary">
                              {e.type.replace(/_/g, " ")}
                            </p>
                            <p className="text-[10px] text-ws-muted tabular-nums truncate">
                              {e.reference}
                            </p>
                          </div>
                          <span className="text-[10px] text-ws-subtle shrink-0">
                            {formatDateTime(e.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}
