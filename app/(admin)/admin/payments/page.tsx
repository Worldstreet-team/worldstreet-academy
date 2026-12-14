"use client"
import { CircleDollarSignIcon } from "@/components/icons"

import * as React from "react"
import Link from "next/link"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { useUser } from "@/components/providers/user-provider"
import { isSuperAdmin } from "@/lib/admin-levels"
import { transferLabel } from "@/lib/payment-channels"
import { isNewSince, type FeedMethod, type FeedRow, type FeedStatus } from "@/lib/payments-feed"
import { Topbar } from "@/components/platform/topbar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PageHeader } from "@/components/shared/page-header"
import {
  adminListOrders,
  adminGetOrderDetail,
  adminListEarnings,
  adminRunReconciliation,
  adminListIncomingPayments,
  type ReconcileFinding,
} from "@/lib/actions/admin-payments"
import { refundEnrollment } from "@/lib/actions/earnings"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { PACKAGE_LABEL } from "@/lib/entitlements"
import {
  money,
  formatDateTime,
  StatusBadge,
  FilterChips,
  Pagination,
} from "@/components/admin/shared"


/* ═════════════ Incoming tab (super admin) ═════════════ */

/** How often the feed re-reads while the tab is visible; TanStack pauses it while the browser tab is hidden. */
const INCOMING_POLL_MS = 15_000

function methodLabel(method: string): string {
  return method === "wallet" ? "WorldStreet wallet" : transferLabel(method)
}

/** Where a row opens: a transfer proof's review page, or the paid-outside learners list. Orders stay on this page. */
function rowHref(row: FeedRow): string | null {
  if (row.source === "proof") return `/admin/payments/espee/${row.id}`
  if (row.source === "grant") return "/admin/enrollments/add"
  return null
}

function IncomingRow({ row, isNew }: { row: FeedRow; isNew: boolean }) {
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-14 font-medium text-fg">
          <span className="truncate">{row.payerName}</span>
          {isNew && (
            <span className="inline-flex shrink-0 items-center rounded-full bg-brand-bg-subtle px-2 py-0.5 text-[10px] font-medium text-brand-text">
              New
            </span>
          )}
        </p>
        {row.payerEmail && row.payerEmail !== row.payerName && (
          <p className="truncate text-12 text-fg-muted">{row.payerEmail}</p>
        )}
        <p className="truncate text-12 text-fg-secondary">{row.forWhat}</p>
        <p className="truncate text-[11px] text-fg-muted tabular-nums">
          {methodLabel(row.method)} · {formatDateTime(row.at)} · {row.reference}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-14 font-semibold tabular-nums text-fg">{money(row.amountMinor, row.currency)}</span>
        <StatusBadge status={row.status} />
      </div>
    </>
  )
  const href = rowHref(row)
  // A new row takes the unread ring (DESIGN.md allows a 2px unread ring) besides the "New" label.
  const className = `flex items-start gap-3 rounded-lg px-2 py-3 -mx-2 ${isNew ? "ring-2 ring-inset ring-brand-solid" : ""}`
  return (
    <li>
      {href ? (
        <Link href={href} className={`${className} transition-colors hover:bg-surface-hover`}>
          {body}
        </Link>
      ) : (
        <div className={className}>{body}</div>
      )}
    </li>
  )
}

function IncomingTab() {
  const [status, setStatus] = React.useState<FeedStatus>("all")
  const [method, setMethod] = React.useState<FeedMethod>("all")
  const [page, setPage] = React.useState(1)
  // The server's clock at the first load: anything created after it is marked new.
  const [seenUntil, setSeenUntil] = React.useState<string | null>(null)

  const { data, isLoading, isError, dataUpdatedAt } = useQuery({
    queryKey: queryKeys.adminIncomingPayments({ status, method, page }),
    // A failed read throws, so one blip mid-poll keeps the last good list instead of blanking it.
    queryFn: async () => {
      const result = await adminListIncomingPayments({ status, method, page })
      if (!result) throw new Error("Payments didn't load")
      return result
    },
    refetchInterval: INCOMING_POLL_MS,
    // Keep the list on screen while a filter or page loads, instead of flashing skeletons.
    placeholderData: (previous) => previous,
  })

  if (data && seenUntil === null) setSeenUntil(data.now)
  const newCount = data ? data.rows.filter((r) => isNewSince(r, seenUntil)).length : 0

  return (
    <div className="space-y-6">
      {/* Totals: confirmed money per currency, never added across currencies. */}
      <section aria-labelledby="incoming-totals" className="space-y-2">
        <h2 id="incoming-totals" className="text-14 font-semibold text-fg">
          Money in
        </h2>
        {isLoading ? (
          <Skeleton className="h-12 rounded-lg" />
        ) : !data ? (
          <p className="text-12 text-error-text">Totals didn&apos;t load. This page tries again on its own.</p>
        ) : data.totals.length === 0 ? (
          <p className="text-12 text-fg-muted">No paid orders in the last 30 days.</p>
        ) : (
          <dl className="space-y-3">
            {data.totals.map((t) => (
              <div key={t.currency} className="grid grid-cols-3 gap-3">
                {(
                  [
                    ["Today", t.todayMinor],
                    ["7 days", t.d7Minor],
                    ["30 days", t.d30Minor],
                  ] as const
                ).map(([label, minor]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-12 text-fg-muted">
                      {label}
                      {data.totals.length > 1 ? ` · ${t.currency}` : ""}
                    </dt>
                    {/* Never truncated: a cut-off amount is a wrong amount. */}
                    <dd className="break-words text-16 font-semibold tabular-nums text-fg">{money(minor, t.currency)}</dd>
                  </div>
                ))}
              </div>
            ))}
          </dl>
        )}
        <p className="text-[11px] text-fg-muted">
          Paid and enrolled orders, by the Lagos day each order was made (an approved transfer counts on its approval
          day). Listed below but not counted: transfer proofs waiting on review, paid-outside learners not yet opened,
          and payments approved or recorded for a learner who already had the program.
        </p>
      </section>

      <div className="space-y-2">
        <FilterChips
          value={status}
          onChange={(v) => {
            setStatus(v)
            setPage(1)
          }}
          options={[
            { value: "all", label: "All" },
            { value: "paid", label: "Paid" },
            { value: "in_progress", label: "In progress" },
            { value: "failed", label: "Failed" },
            { value: "refunded", label: "Refunded" },
          ]}
        />
        <FilterChips
          value={method}
          onChange={(v) => {
            setMethod(v)
            setPage(1)
          }}
          options={[
            { value: "all", label: "Any method" },
            { value: "wallet", label: "Wallet" },
            { value: "espee", label: "ESPEES" },
            { value: "bank", label: "Bank" },
            { value: "usdt", label: "USDT" },
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-12 text-fg-muted">
        <span>
          <span aria-live="polite">
            {newCount > 0
              ? `${newCount} new since you opened this page`
              : "Updates on its own while this page is open"}
          </span>
          {dataUpdatedAt > 0 && ` · checked ${new Date(dataUpdatedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })}`}
          {isError && data && (
            <span className="text-error-text"> · couldn&apos;t refresh, showing the last result</span>
          )}
        </span>
        {newCount > 0 && data && (
          <Button size="sm" variant="ghost" onClick={() => setSeenUntil(data.now)}>
            Mark as seen
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : !data ? (
        <p className="text-14 text-error-text">Payments didn&apos;t load. This page tries again on its own every 15 seconds.</p>
      ) : data.rows.length === 0 ? (
        <EmptyState icon={CircleDollarSignIcon} title="No payments" description="No payments match these filters." />
      ) : (
        <>
          <ul>
            {data.rows.map((row) => (
              <IncomingRow key={row.key} row={row} isNew={isNewSince(row, seenUntil)} />
            ))}
          </ul>
          <Pagination page={data.page} pageCount={data.pageCount} onPageChange={setPage} />
        </>
      )}
    </div>
  )
}

/* ═════════════ Orders tab ═════════════ */

function OrdersTab() {
  const queryClient = useQueryClient()
  const [status, setStatus] = React.useState("all")
  const [page, setPage] = React.useState(1)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [refundOpen, setRefundOpen] = React.useState(false)
  const [refundReason, setRefundReason] = React.useState("")
  const [refundError, setRefundError] = React.useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminOrders({ status, page }),
    queryFn: () => adminListOrders({ status, page }),
  })

  const { data: detail } = useQuery({
    queryKey: selectedId ? queryKeys.adminOrderDetail(selectedId) : ["admin", "order", "none"],
    queryFn: () => (selectedId ? adminGetOrderDetail(selectedId) : null),
    enabled: !!selectedId,
  })

  const refund = useMutation({
    mutationFn: ({ enrollmentId, reason }: { enrollmentId: string; reason: string }) =>
      refundEnrollment(enrollmentId, reason),
    onSuccess: (res) => {
      if (!res.success) {
        setRefundError(res.error ?? "Refund failed")
      } else {
        setRefundError(null)
        setRefundOpen(false)
        setRefundReason("")
        queryClient.invalidateQueries({ queryKey: ["admin", "orders"] })
        if (selectedId) {
          queryClient.invalidateQueries({ queryKey: queryKeys.adminOrderDetail(selectedId) })
        }
      }
    },
  })

  return (
    <div className="space-y-4">
      <FilterChips
        value={status}
        onChange={(v) => {
          setStatus(v)
          setPage(1)
        }}
        options={[
          { value: "all", label: "All" },
          { value: "enrolled", label: "Enrolled" },
          { value: "paid", label: "Paid" },
          { value: "failed", label: "Failed" },
          { value: "refunded", label: "Refunded" },
          { value: "payment_requested", label: "Requested" },
        ]}
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-14 rounded-lg" />
          ))}
        </div>
      ) : !data || data.orders.length === 0 ? (
        <EmptyState
          icon={CircleDollarSignIcon}
          title="No orders"
          description="No orders match this filter."
        />
      ) : (
        <>
          <div className="rounded-lg border border-line-subtle bg-surface-elevated overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Course</TableHead>
                  <TableHead className="hidden md:table-cell">Buyer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="hidden lg:table-cell">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.orders.map((o) => (
                  <TableRow key={o.id} className="cursor-pointer" onClick={() => setSelectedId(o.id)}>
                    <TableCell>
                      <p className="font-medium truncate max-w-[180px]">{o.courseTitle}</p>
                      {o.packageKey && (
                        <p className="text-[10px] text-muted-foreground">{PACKAGE_LABEL[o.packageKey]}</p>
                      )}
                      <p className="text-[10px] text-muted-foreground tabular-nums truncate max-w-[180px]">
                        {o.reference}
                      </p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <p className="truncate max-w-[160px]">{o.buyerName}</p>
                      <p className="text-[10px] text-muted-foreground truncate max-w-[160px]">
                        {o.buyerEmail}
                      </p>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={o.status} />
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      {money(o.amountMinor, o.currency)}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-muted-foreground">
                      {formatDateTime(o.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination page={data.page} pageCount={data.pageCount} onPageChange={setPage} />
        </>
      )}

      {/* Order detail dialog */}
      <Dialog open={!!selectedId} onOpenChange={(open) => !open && setSelectedId(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85dvh] overflow-y-auto">
          {detail ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  {detail.courseTitle}
                  <StatusBadge status={detail.status} />
                </DialogTitle>
                <DialogDescription>
                  {detail.buyerName} · {detail.buyerEmail}{detail.packageKey ? ` · ${PACKAGE_LABEL[detail.packageKey]}` : ""}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-12">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-surface-hover px-2.5 py-2">
                    <p className="text-muted-foreground text-[10px]">Amount</p>
                    <p className="font-semibold text-14 tabular-nums">
                      {money(detail.amountMinor, detail.currency)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-surface-hover px-2.5 py-2">
                    <p className="text-muted-foreground text-[10px]">Enrollment</p>
                    <p className="font-medium capitalize">
                      {detail.enrollment ? detail.enrollment.status : "none"}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="text-[10px] text-muted-foreground mb-1">Reference / charge</p>
                  <p className="tabular-nums text-[10px] break-all">{detail.reference}</p>
                  {detail.chargeId && (
                    <p className="tabular-nums text-[10px] break-all text-muted-foreground">
                      {detail.chargeId}
                    </p>
                  )}
                </div>

                {detail.earning && (
                  <div className="rounded-lg border border-line-subtle px-2.5 py-2 flex items-center justify-between">
                    <span className="text-muted-foreground">Instructor earning</span>
                    <span className="flex items-center gap-2">
                      {money(detail.earning.netMinor)}
                      <StatusBadge status={detail.earning.status} />
                    </span>
                  </div>
                )}

                <div>
                  <p className="text-[10px] text-muted-foreground mb-1.5">Timeline</p>
                  <div className="space-y-1.5">
                    {detail.history.map((h, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-brand-solid mt-1 shrink-0" />
                        <div>
                          <span className="font-medium capitalize">
                            {h.status.replace(/_/g, " ")}
                          </span>
                          <span className="text-muted-foreground">
                            {" "}
                            · {formatDateTime(h.at)}
                          </span>
                          {h.note && <p className="text-muted-foreground">{h.note}</p>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {detail.events.length > 0 && (
                  <div>
                    <p className="text-[10px] text-muted-foreground mb-1.5">Payment events</p>
                    <div className="flex flex-wrap gap-1">
                      {detail.events.map((e) => (
                        <Badge key={e.id} variant="outline" className="text-[9px]">
                          {e.type.replace(/_/g, " ")}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {detail.refundable && detail.enrollment && (
                <DialogFooter>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setRefundError(null)
                      // 2026-11-12: a reason typed for another purchase (a refusal leaves it in the box) carried over.
                      setRefundReason("")
                      setRefundOpen(true)
                    }}
                  >
                    Refund purchase
                  </Button>
                </DialogFooter>
              )}
            </>
          ) : (
            <div className="space-y-2 py-4">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-24 w-full" />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Refund confirm */}
      <Dialog open={refundOpen} onOpenChange={setRefundOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Refund this purchase?</DialogTitle>
            <DialogDescription>
              Re-credits the student&apos;s Worldstreet wallet in full, revokes course access, and
              claws back the instructor&apos;s share from the earnings ledger. This can&apos;t be
              undone from here.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            placeholder="Reason (required, kept in the audit trail)…"
            className="text-12 min-h-16"
          />
          {refundError && <p className="text-12 text-error-text">{refundError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRefundOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!refundReason.trim() || refund.isPending}
              onClick={() => {
                if (detail?.enrollment) {
                  refund.mutate({ enrollmentId: detail.enrollment.id, reason: refundReason })
                }
              }}
            >
              {refund.isPending ? "Refunding…" : "Confirm refund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/* ═════════════ Earnings tab ═════════════ */

function EarningsTab() {
  const [status, setStatus] = React.useState("all")
  const [page, setPage] = React.useState(1)

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminEarnings({ status, page }),
    queryFn: () => adminListEarnings({ status, page }),
  })

  return (
    <div className="space-y-4">
      <FilterChips
        value={status}
        onChange={(v) => {
          setStatus(v)
          setPage(1)
        }}
        options={[
          { value: "all", label: "All" },
          { value: "pending", label: "Pending" },
          { value: "cleared", label: "Cleared" },
          { value: "reversed", label: "Reversed" },
        ]}
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-12 rounded-lg" />
          ))}
        </div>
      ) : !data || data.earnings.length === 0 ? (
        <EmptyState
          icon={CircleDollarSignIcon}
          title="No earnings rows"
          description="No instructor earnings match this filter."
        />
      ) : (
        <>
          <div className="rounded-lg border border-line-subtle bg-surface-elevated overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Instructor</TableHead>
                  <TableHead className="hidden md:table-cell">Course</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Net</TableHead>
                  <TableHead className="hidden lg:table-cell">Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.earnings.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <p className="font-medium truncate max-w-[160px] flex items-center gap-1.5">
                        {e.instructorName}
                        {e.kind === "adjustment" && (
                          <Badge variant="destructive" className="text-[8px]">clawback</Badge>
                        )}
                        {e.kind === "referral" && (
                          <Badge variant="secondary" className="text-[8px]">referral</Badge>
                        )}
                      </p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-muted-foreground">
                      <span className="truncate max-w-[200px] block">{e.courseTitle}</span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={e.status} />
                    </TableCell>
                    <TableCell
                      className={`text-right font-semibold tabular-nums ${e.netMinor < 0 ? "text-error-text" : ""}`}
                    >
                      {money(e.netMinor)}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-muted-foreground">
                      {formatDateTime(e.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pagination page={data.page} pageCount={data.pageCount} onPageChange={setPage} />
        </>
      )}
    </div>
  )
}

/* ═════════════ Reconcile tab ═════════════ */

function ReconcileTab() {
  const [result, setResult] = React.useState<{
    findings: ReconcileFinding[]
    checkedOrders: number
    error?: string
  } | null>(null)

  const run = useMutation({
    mutationFn: () => adminRunReconciliation(),
    onSuccess: (res) => {
      setResult({
        findings: res.findings,
        checkedOrders: res.checkedOrders,
        error: res.success ? undefined : res.error,
      })
    },
  })

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4 space-y-2">
        <h3 className="text-14 font-semibold">Wallet reconciliation</h3>
        <p className="text-12 text-muted-foreground leading-[1.625]">
          Compares academy orders against the central wallet&apos;s charge records: missing
          charges, amount drift, refunded charges still granting access, and orphaned charges.
          This report is <span className="font-medium text-foreground">read-only</span> — to
          repair access drift, run{" "}
          <code className="text-[10px] bg-surface-hover px-1 py-0.5 rounded-xs">
            node scripts/reconcile-orders.mjs --heal
          </code>{" "}
          from ops.
        </p>
        <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? "Checking against wallet…" : "Run report"}
        </Button>
      </div>

      {result && (
        <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4 space-y-2">
          {result.error ? (
            <p className="text-12 text-error-text">{result.error}</p>
          ) : result.findings.length === 0 ? (
            <p className="text-12 text-success-text font-medium">
              Clean — {result.checkedOrders} orders agree with the wallet service.
            </p>
          ) : (
            <>
              <p className="text-12 font-semibold">
                {result.findings.length} finding{result.findings.length === 1 ? "" : "s"} across{" "}
                {result.checkedOrders} orders
              </p>
              <div className="space-y-1.5">
                {result.findings.map((f, i) => (
                  <div key={i} className="flex items-start gap-2 text-12">
                    <span
                      className={`h-1.5 w-1.5 rounded-full mt-1.5 shrink-0 ${
                        f.severity === "error" ? "bg-error-solid" : "bg-orange-500"
                      }`}
                    />
                    <p className="tabular-nums text-[11px] break-all">{f.message}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/* ═════════════ Page ═════════════ */

export default function AdminPaymentsPage() {
  // Cosmetic: adminListIncomingPayments enforces the super admin on the server.
  const superAdmin = isSuperAdmin(useUser())
  return (
    <>
      <Topbar variant="admin" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
        <PageHeader
          title="Payments"
          subline={
            superAdmin
              ? "Every payment as it comes in, orders, instructor earnings and wallet reconciliation."
              : "Orders, instructor earnings and wallet reconciliation."
          }
        />

        <Tabs defaultValue={superAdmin ? "incoming" : "orders"}>
          <TabsList>
            {superAdmin && <TabsTrigger value="incoming">Incoming</TabsTrigger>}
            <TabsTrigger value="orders">Orders</TabsTrigger>
            <TabsTrigger value="earnings">Earnings</TabsTrigger>
            <TabsTrigger value="reconcile">Reconcile</TabsTrigger>
          </TabsList>
          {superAdmin && (
            <TabsContent value="incoming">
              <IncomingTab />
            </TabsContent>
          )}
          <TabsContent value="orders">
            <OrdersTab />
          </TabsContent>
          <TabsContent value="earnings">
            <EarningsTab />
          </TabsContent>
          <TabsContent value="reconcile">
            <ReconcileTab />
          </TabsContent>
        </Tabs>
        </div>
      </div>
    </>
  )
}
