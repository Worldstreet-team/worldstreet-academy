"use client"
import { UserCheck } from "@/components/icons"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { FilterChips, Pagination, formatDate } from "@/components/admin/shared"
import { adminPaidLearnerRegister, type PaidRegisterPayment } from "@/lib/actions/admin-access-grants"
import { queryKeys } from "@/lib/hooks/queries/keys"

/*
 * Everyone with a paid place, for the whole admin team (Owen, 2026-12-15).
 * Read-only and without amounts: recording and changing a payment stays on
 * the super admin's page (/admin/enrollments/add).
 */

const PAYMENT_LABEL: Record<PaidRegisterPayment, string> = {
  full: "Full payment",
  part: "Part payment",
  unconfirmed: "Not confirmed",
}

const PAYMENT_TONE: Record<PaidRegisterPayment, string> = {
  full: "text-ws-success",
  part: "text-foreground",
  unconfirmed: "text-muted-foreground",
}

const FILTERS: { value: PaidRegisterPayment | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "full", label: "Full payment" },
  { value: "part", label: "Part payment" },
  { value: "unconfirmed", label: "Not confirmed" },
]

export default function PaidLearnersPage() {
  const [payment, setPayment] = React.useState<PaidRegisterPayment | "all">("all")
  const [search, setSearch] = React.useState("")
  const [debounced, setDebounced] = React.useState("")
  const [page, setPage] = React.useState(1)

  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 350)
    return () => clearTimeout(t)
  }, [search])

  const filters = { payment, search: debounced || undefined, page }
  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminPaidRegister(filters),
    queryFn: () => adminPaidLearnerRegister(filters),
  })

  const places = data ? data.counts.full + data.counts.part + data.counts.unconfirmed : 0

  return (
    <>
      <Topbar variant="admin" />
      <div className="flex-1 px-6 pb-24 pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-6">
          <PageHeader
            title="Paid learners"
            subline="Everyone who has paid for a place: their program, their plan and whether they paid in full."
          />
          {data && places > 0 && (
            <p className="text-sm text-muted-foreground">
              {data.learners} learner{data.learners === 1 ? "" : "s"} · {places} place{places === 1 ? "" : "s"} · {data.open} open ·{" "}
              {places - data.open} not opened yet
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Search name, email or program…"
              className="h-10 max-w-xs text-sm"
              aria-label="Search paid learners"
            />
            <FilterChips
              value={payment}
              onChange={(v) => {
                setPayment(v)
                setPage(1)
              }}
              options={FILTERS.map((f) => ({ ...f, count: f.value === "all" ? (data ? places : undefined) : data?.counts[f.value] }))}
            />
          </div>

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 rounded-lg" />
              ))}
            </div>
          ) : !data || data.rows.length === 0 ? (
            <EmptyState icon={UserCheck} title="Nobody here" description="Learners show up here once their payment is recorded." />
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border border-ws-hairline">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Learner</TableHead>
                      <TableHead>Program</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Access</TableHead>
                      <TableHead>Paid on</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>
                          <p className="text-sm font-medium">{r.name || r.email}</p>
                          {r.name && <p className="text-xs text-muted-foreground">{r.email}</p>}
                        </TableCell>
                        <TableCell className="text-sm">{r.courseTitle}</TableCell>
                        <TableCell className="text-sm">{r.tier ?? "—"}</TableCell>
                        <TableCell className={`text-sm font-medium ${PAYMENT_TONE[r.payment]}`}>{PAYMENT_LABEL[r.payment]}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{r.open ? "Open" : "Not opened yet"}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{formatDate(r.paidAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination page={data.page} pageCount={data.pageCount} onPageChange={setPage} />
            </>
          )}
        </div>
      </div>
    </>
  )
}
