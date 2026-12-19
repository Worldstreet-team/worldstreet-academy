"use client"
import { CircleAlertIcon } from "@/components/icons"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { adminListEvents, type AdminEventRow } from "@/lib/actions/admin-events"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { formatDateTime, FilterChips, Pagination } from "@/components/admin/shared"
import { cn } from "@/lib/utils"

type Level = AdminEventRow["level"]
type LevelFilter = "all" | Level

const LEVEL_LABEL: Record<Level, string> = { error: "Error", warn: "Warning", info: "Info" }
const LEVEL_TONE: Record<Level, string> = {
  error: "bg-ws-danger/15 text-ws-danger",
  warn: "bg-ws-warning/15 text-ws-warning",
  info: "bg-ws-chip text-ws-muted",
}

const FIELD =
  "h-11 w-full appearance-none rounded-full border border-ws-hairline bg-ws-surface pl-4 pr-9 text-[14px] font-medium text-ws-primary outline-none transition-colors duration-[var(--ws-motion-fast)] hover:bg-ws-raised focus-visible:border-ws-muted/50 focus-visible:ring-2 focus-visible:ring-ws-brand/30 md:h-10 sm:w-56 dark:border-transparent"

const PRE =
  "max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-ws-raised p-3 font-mono text-[11px] leading-relaxed text-ws-muted"

function EventDetails({ row }: { row: AdminEventRow }) {
  return (
    <div className="space-y-3 px-4 pb-4 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <dt className="text-ws-subtle">Event</dt>
        <dd className="break-all font-mono text-ws-primary">{row.event}</dd>
        <dt className="text-ws-subtle">Path</dt>
        <dd className="break-all text-ws-primary">{row.path ?? "None"}</dd>
        <dt className="text-ws-subtle">Ref</dt>
        <dd className="break-all font-mono text-ws-primary">{row.digest ?? "None"}</dd>
        <dt className="text-ws-subtle">Person</dt>
        <dd className="break-all text-ws-primary">
          {row.user ? `${row.user.name} · ${row.user.email}` : "None"}
        </dd>
      </dl>
      {row.stack && (
        <div>
          <p className="mb-1 text-ws-subtle">Stack</p>
          <pre className={PRE}>{row.stack}</pre>
        </div>
      )}
      <div>
        <p className="mb-1 text-ws-subtle">Details</p>
        <pre className={PRE}>{row.meta}</pre>
      </div>
    </div>
  )
}

function EventRow({ row, open, onToggle }: { row: AdminEventRow; open: boolean; onToggle: () => void }) {
  return (
    <li className="border-b border-ws-hairline last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full min-w-0 flex-col gap-1.5 px-4 py-3 text-left transition-colors hover:bg-ws-raised"
      >
        <span className="flex flex-wrap items-center gap-2 text-xs text-ws-muted">
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium", LEVEL_TONE[row.level])}>
            {LEVEL_LABEL[row.level]}
          </span>
          <span className="font-medium text-ws-primary">{row.area}</span>
          <span className="tabular-nums">{formatDateTime(row.createdAt)}</span>
        </span>
        <span className={cn("block break-words text-sm text-ws-primary", !open && "line-clamp-2")}>
          {row.message}
        </span>
        {row.user && <span className="block truncate text-xs text-ws-muted">{row.user.name}</span>}
      </button>
      {open && <EventDetails row={row} />}
    </li>
  )
}

export default function AdminEventsPage() {
  const [level, setLevel] = React.useState<LevelFilter>("all")
  const [area, setArea] = React.useState("all")
  const [search, setSearch] = React.useState("")
  const [q, setQ] = React.useState("")
  const [page, setPage] = React.useState(1)
  const [openId, setOpenId] = React.useState<string | null>(null)

  React.useEffect(() => {
    const t = setTimeout(() => setQ(search), 350)
    return () => clearTimeout(t)
  }, [search])

  const filters = {
    level: level === "all" ? undefined : level,
    area: area === "all" ? undefined : area,
    q: q.trim() || undefined,
    page,
  }
  const filtered = !!(filters.level || filters.area || filters.q)

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminEvents(filters),
    queryFn: () => adminListEvents(filters),
    refetchInterval: 30_000,
  })

  const errors = data?.errors24h ?? 0

  return (
    <>
      <Topbar variant="admin" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-6">
          <PageHeader
            title="Event log"
            subline="Errors and warnings from the platform. Kept for 30 days."
          />

          {data && (
            <p className="text-sm text-ws-muted">
              <span className={cn("font-semibold tabular-nums", errors > 0 ? "text-ws-danger" : "text-ws-primary")}>
                {errors}
              </span>{" "}
              {errors === 1 ? "error" : "errors"} in the last 24 hours
            </p>
          )}

          <FilterChips
            value={level}
            onChange={(v) => {
              setLevel(v)
              setPage(1)
            }}
            options={[
              { value: "all", label: "All" },
              { value: "error", label: "Errors" },
              { value: "warn", label: "Warnings" },
              { value: "info", label: "Info" },
            ]}
          />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              maxLength={100}
              placeholder="Search message, event, path or ref…"
              className="sm:max-w-xs"
            />
            <select
              aria-label="Area"
              value={area}
              onChange={(e) => {
                setArea(e.target.value)
                setPage(1)
              }}
              className={FIELD}
            >
              <option value="all">All areas</option>
              {(data?.areas ?? []).map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-16 rounded-lg" />
              ))}
            </div>
          ) : !data || data.rows.length === 0 ? (
            <EmptyState
              icon={CircleAlertIcon}
              title={filtered ? "No events match these filters" : "No events yet"}
              description={
                filtered
                  ? "Try another level, area or search."
                  : "Errors and warnings from the platform will show up here."
              }
            />
          ) : (
            <>
              <ul className="overflow-hidden rounded-lg border border-ws-hairline bg-ws-surface">
                {data.rows.map((row) => (
                  <EventRow
                    key={row.id}
                    row={row}
                    open={openId === row.id}
                    onToggle={() => setOpenId(openId === row.id ? null : row.id)}
                  />
                ))}
              </ul>
              <Pagination page={data.page} pageCount={data.pageCount} onPageChange={setPage} />
            </>
          )}
        </div>
      </div>
    </>
  )
}
