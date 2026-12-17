"use client"

import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Video } from "@/components/icons"
import { Topbar } from "@/components/platform/topbar"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { adminListClasses, type AdminClassRow } from "@/lib/actions/admin-classes"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { formatDateTime } from "@/components/admin/shared"

/**
 * Live classes (team ask, 2026-12-17): what is live now and what is coming up,
 * with a Join button on each live class so an admin can observe it. Join opens
 * the same class link a student uses; the admin shows in the room's people list.
 */
export default function AdminClassesPage() {
  const { data, isLoading, isSuccess } = useQuery({
    queryKey: queryKeys.adminClasses,
    queryFn: () => adminListClasses(),
    // A class going live shows here without a reload.
    refetchInterval: 30_000,
  })

  return (
    <>
      <Topbar variant="admin" breadcrumbOverrides={{ classes: "Live classes" }} />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
          <PageHeader
            title="Live classes"
            subline="Join any class that is live to observe it. The tutor and students will see you in the room."
          />

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 rounded-lg" />
              ))}
            </div>
          ) : isSuccess && !data ? (
            <p className="rounded-lg border border-ws-hairline bg-ws-surface p-4 text-sm text-ws-danger">
              The classes could not be loaded. Reload the page to try again.
            </p>
          ) : (
            data && (
              <>
                <section className="space-y-3">
                  <h2 className="text-sm font-semibold text-ws-primary">Live now</h2>
                  {data.live.length === 0 ? (
                    <EmptyState
                      icon={Video}
                      title="No class is live"
                      description="When a tutor starts a class it shows here with a Join button."
                    />
                  ) : (
                    <ul className="space-y-2">
                      {data.live.map((c) => (
                        <ClassRow key={c.id} row={c} live />
                      ))}
                    </ul>
                  )}
                </section>

                {data.upcoming.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="text-sm font-semibold text-ws-primary">Coming up</h2>
                    <ul className="space-y-2">
                      {data.upcoming.map((c) => (
                        <ClassRow key={c.id} row={c} />
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )
          )}
        </div>
      </div>
    </>
  )
}

function ClassRow({ row, live = false }: { row: AdminClassRow; live?: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-ws-hairline bg-ws-surface px-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ws-primary">{row.title}</p>
        <p className="truncate text-xs text-ws-muted">
          {row.course} · {row.host}
          {live ? ` · ${row.inRoom} in the room` : ""}
        </p>
      </div>
      <span className="shrink-0 text-[11px] tabular-nums text-ws-subtle">
        {row.at ? `${live ? "Started" : "Starts"} ${formatDateTime(row.at)}` : live ? "Live" : "Time not set"}
      </span>
      {live && (
        <Button size="sm" render={<Link href={`/dashboard/meetings?join=${row.id}`} />}>
          Join
        </Button>
      )}
    </li>
  )
}
