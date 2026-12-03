"use client"
import { CalendarClockIcon, ChevronRightIcon } from "@/components/icons"

import { TILE_ROW, TILE_ROWS } from "@/components/dashboard/tile-bits"
import { CardHeader, CardShell } from "@/components/ui/system"
import { useUpcomingClasses } from "@/lib/hooks/queries"

/**
 * Scheduled course classes (spec §12 "Upcoming classes") on the meetings page,
 * above Course Sessions. Renders nothing when there are none — the dashboard
 * tile carries the empty-state copy. Choosing a class runs the page's normal
 * join, which says when a class hasn't started yet.
 */
export function UpcomingClassesList({ onJoin }: { onJoin: (meetingId: string) => void }) {
  const { data: classes = [] } = useUpcomingClasses()
  // Read per render to tell a late class from a future one; the minute refetch re-renders, so staleness is bounded.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now()
  if (classes.length === 0) return null

  return (
    <CardShell className="h-auto">
      <CardHeader
        title="Upcoming classes"
        right={<span className="text-[13px] tabular-nums text-muted-foreground">{classes.length} scheduled</span>}
      />
      <ul className={TILE_ROWS}>
        {classes.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onJoin(c.id)}
              className={TILE_ROW}
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-ws-brand/10">
                <CalendarClockIcon size={16} className="text-ws-gold" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-ws-primary">{c.title}</span>
                <span className="block truncate text-[12.5px] text-ws-muted">
                  {new Date(c.scheduledAt).getTime() <= now ? (
                    "Waiting for your instructor"
                  ) : (
                    <span className="tabular-nums">
                      {new Date(c.scheduledAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                  )}
                  {c.courseTitle ? ` · ${c.courseTitle}` : ""}
                </span>
              </span>
              <ChevronRightIcon size={14} className="shrink-0 text-ws-subtle" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </CardShell>
  )
}
