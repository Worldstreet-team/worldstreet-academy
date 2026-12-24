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
                ? "Who is learning and what needs you."
                : "What came in, who is learning and what needs you."
            }
          />

          {/* 2026-11-12: a failed load (the action returns null) kept the skeleton up forever. */}
          {isSuccess && !data ? (
            <p className="rounded-lg border border-ws-hairline bg-ws-surface p-5 text-sm text-ws-danger">
              Couldn&apos;t load the overview. Reload the page to try again.
            </p>
          ) : isLoading || !data ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-28 rounded-lg" />
              ))}
            </div>
          ) : (
            <>
              {/* 2026-12-24 (Greg): the money leads, in plain words. What came through the platform
                  is never added to what people paid outside it, and "pending" is spelt out. */}
              {data.showMoney && (
                <section className="space-y-3">
                  <h2 className="text-base font-semibold text-ws-primary">Money</h2>
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <Link href="/admin/payments" className="block rounded-lg transition-opacity hover:opacity-90">
                      <StatTile
                        size="lg"
                        className="h-full"
                        label="Paid through the platform"
                        value={money(data.totals.worldStreetRevenueMinor)}
                        context={`${data.totals.worldStreetPayments.toLocaleString()} ${
                          data.totals.worldStreetPayments === 1 ? "payment" : "payments"
                        } from WorldStreet wallets. This is the money the Academy itself received.`}
                        icon={<CircleDollarSign size={20} strokeWidth={2} />}
                        tone="gold"
                      />
                    </Link>
                    <Link href="/admin/payments" className="block rounded-lg transition-opacity hover:opacity-90">
                      <StatTile
                        size="lg"
                        className="h-full"
                        label="Paid outside, added by an admin"
                        value={money(data.totals.outsideRevenueMinor - data.totals.tokenMinor)}
                        context={`${(data.totals.outsidePlaces - data.totals.tokenPlaces).toLocaleString()} places. This money did not pass through the platform; it is what the admin wrote down.${
                          data.totals.tokenPlaces > 0
                            ? ` ${data.totals.tokenPlaces.toLocaleString()} staff and test places (${money(data.totals.tokenMinor)}) are left out.`
                            : ""
                        }`}
                        icon={<Users size={20} strokeWidth={2} />}
                      />
                    </Link>
                    <Link href="/admin/payments" className="block rounded-lg transition-opacity hover:opacity-90">
                      <StatTile
                        size="lg"
                        className="h-full"
                        label="Instructor shares not paid out"
                        value={money(data.totals.pendingEarningsMinor)}
                        context={`Part of the platform money above, set aside for program owners and still held. Not extra money. ${money(
                          data.totals.clearedEarningsMinor
                        )} paid out so far.`}
                        icon={<Inbox size={20} strokeWidth={2} />}
                      />
                    </Link>
                  </div>
                </section>
              )}

              <section className="space-y-3">
                <h2 className="text-base font-semibold text-ws-primary">People and programs</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <StatTile
                    size="lg"
                    label="Users"
                    value={data.totals.users.toLocaleString()}
                    context={`${data.totals.instructors} instructors`}
                    icon={<Users size={20} strokeWidth={2} />}
                  />
                  <StatTile
                    size="lg"
                    label="Published courses"
                    value={data.totals.publishedCourses.toLocaleString()}
                    context={`${data.totals.activeEnrollments.toLocaleString()} active enrollments`}
                    icon={<BookOpen size={20} strokeWidth={2} />}
                  />
                  <StatTile
                    size="lg"
                    label="Tutor applications waiting"
                    value={data.totals.pendingApplications.toLocaleString()}
                    context={`Last 30 days: ${data.funnel.submitted30d} in, ${data.funnel.approved30d} approved, ${data.funnel.rejected30d} rejected`}
                    icon={<Inbox size={20} strokeWidth={2} />}
                  />
                </div>
              </section>

              {/* 2026-12-14 (Owen): how many people each class and each live session has. */}
              <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-2 gap-4">
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-base font-semibold text-ws-primary">Learners per class</h2>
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
                          className="flex items-center justify-between gap-3 rounded-sm px-2 py-2.5 transition-colors hover:bg-ws-raised"
                        >
                          <span className="min-w-0 truncate text-sm font-medium text-ws-primary">{c.title}</span>
                          <span className="shrink-0 text-sm tabular-nums text-ws-muted">
                            {c.learners.toLocaleString()} {c.learners === 1 ? "learner" : "learners"}
                          </span>
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-5">
                  <h2 className="mb-3 text-sm font-semibold text-ws-primary">Recent live sessions</h2>
                  {data.recentSessions.length === 0 ? (
                    <p className="text-xs text-ws-muted py-6 text-center">No live sessions yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {data.recentSessions.map((s) => (
                        <div key={s.id} className="flex items-center justify-between gap-3 rounded-sm px-2 py-2.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ws-primary">{s.title}</p>
                            <p className="text-[10px] text-ws-muted">
                              {s.live ? "Live now" : s.startedAt ? formatDateTime(s.startedAt) : "—"}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm tabular-nums text-ws-muted">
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
              <div className="rounded-lg border border-ws-hairline bg-ws-surface p-5">
                {/* 2026-11-12: the total split by channel; each bar stacks WorldStreet (gold) under outside (grey). */}
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-3">
                  <h2 className="text-base font-semibold text-ws-primary">Money in, last 14 days</h2>
                  {/* <span className="text-xs tabular-nums text-ws-muted">
                    {money(data.revenueByDay.reduce((s, d) => s + d.minor, 0))} total
                  </span> */}
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-ws-muted">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-ws-brand" aria-hidden />
                      {money(data.revenueByDay.reduce((s, d) => s + d.worldStreetMinor, 0))} through the platform
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-ws-subtle" aria-hidden />
                      {money(data.revenueByDay.reduce((s, d) => s + d.outsideMinor, 0))} paid outside
                    </span>
                  </span>
                </div>
                {(() => {
                  const max = Math.max(...data.revenueByDay.map((d) => d.minor), 1)
                  return (
                    <div className="flex items-end gap-1.5 h-36">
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
                                ? `${money(d.worldStreetMinor)} through the platform · ${money(d.outsideMinor)} paid outside`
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
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-base font-semibold text-ws-primary">Recent applications</h2>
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
                          className="flex items-center gap-3 rounded-sm px-2 py-2.5 transition-colors hover:bg-ws-raised"
                        >
                          <Avatar className="h-7 w-7">
                            {a.applicantAvatar && <AvatarImage src={a.applicantAvatar} />}
                            <AvatarFallback className="text-[10px] bg-ws-chip text-ws-primary">
                              {a.applicantName[0]?.toUpperCase() ?? "?"}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium truncate text-ws-primary">{a.applicantName}</p>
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
                <div className="rounded-lg border border-ws-hairline bg-ws-surface p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-base font-semibold text-ws-primary">Recent payment events</h2>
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
                          className="flex items-center justify-between gap-3 rounded-sm px-2 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate capitalize text-ws-primary">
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
