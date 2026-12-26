"use client"
import { CircleDollarSignIcon } from "@/components/icons"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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
  type ReconcileFinding,
} from "@/lib/actions/admin-payments"
import { refundEnrollment } from "@/lib/actions/earnings"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { PACKAGE_LABEL } from "@/lib/entitlements"
import { OUTSIDE_COUNTED_FROM_LABEL } from "@/lib/payment-channels"
import {
  money,
  formatDateTime,
  StatusBadge,
  FilterChips,
  Pagination,
} from "@/components/admin/shared"


/** How the money moved, in plain words. $1 or less recorded outside is a staff or test place. */
function howPaid(o: { channel: "platform" | "outside"; amountMinor: number; method: string }): string {
  if (o.channel === "platform") return o.method
  return o.amountMinor <= 100 ? "Staff or test place" : `Outside: ${o.method}`
}

/** An instructor's share: "pending" and "cleared" in the admins' words. */
const SHARE_LABEL: Record<string, string> = {
  pending: "Not paid out yet",
  cleared: "Paid out",
  reversed: "Taken back",
}

/* ═════════════ Orders tab ═════════════ */

function OrdersTab() {
  const queryClient = useQueryClient()
  const [status, setStatus] = React.useState("all")
  const [channel, setChannel] = React.useState("all")
  const [page, setPage] = React.useState(1)
  // The search runs when the admin presses Enter or Search, not on every key.
  const [typed, setTyped] = React.useState("")
  const [q, setQ] = React.useState("")
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [refundOpen, setRefundOpen] = React.useState(false)
  const [refundReason, setRefundReason] = React.useState("")
  const [refundError, setRefundError] = React.useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminOrders({ status, channel, q, page }),
    queryFn: () => adminListOrders({ status, channel, q, page }),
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
      {/* 2026-12-24 (Greg): who paid, when and how. Money that came through the platform
          is kept apart from places an admin added for people who paid outside it. */}
      <FilterChips
        value={channel}
        onChange={(v) => {
          setChannel(v)
          setPage(1)
        }}
        options={[
          { value: "all", label: "All payments" },
          { value: "platform", label: "Paid through the platform" },
          { value: "outside", label: "Paid outside, added by an admin" },
          { value: "token", label: "Staff and test places ($1 or less)" },
        ]}
      />
      <FilterChips
        value={status}
        onChange={(v) => {
          setStatus(v)
          setPage(1)
        }}
        options={[
          { value: "all", label: "Any status" },
          { value: "enrolled", label: "Enrolled" },
          { value: "paid", label: "Paid" },
          { value: "failed", label: "Failed" },
          { value: "refunded", label: "Refunded" },
          { value: "payment_requested", label: "Requested" },
        ]}
      />

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setQ(typed.trim())
          setPage(1)
        }}
      >
        <Input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Find a payer by name or email"
          aria-label="Find a payer by name or email"
          className="h-10 w-full max-w-sm text-sm"
        />
        <Button type="submit" variant="outline" size="sm">
          Search
        </Button>
        {q && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setTyped("")
              setQ("")
              setPage(1)
            }}
          >
            Clear
          </Button>
        )}
      </form>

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
          {channel === "all" ? (
            // The two sides are never added together (Mr Greg, 2026-12-26).
            <p className="text-sm text-ws-muted">
              <span className="font-display text-lg font-semibold tabular-nums text-ws-primary">
                {money(data.paidMinor - data.outsideMinor)}
              </span>{" "}
              from {(data.paidCount - data.outsideCount).toLocaleString()} paid through the platform.{" "}
              <span className="font-display text-lg font-semibold tabular-nums text-ws-primary">
                {money(data.outsideMinor)}
              </span>{" "}
              from {data.outsideCount.toLocaleString()} paid outside and added by an admin
              {q ? `, for "${q}"` : ""}. Failed and refunded payments are not counted, and staff and test places of
              $1 or less are left out.
            </p>
          ) : (
            <p className="text-sm text-ws-muted">
              <span className="font-display text-lg font-semibold tabular-nums text-ws-primary">
                {money(data.paidMinor)}
              </span>{" "}
              from {data.paidCount.toLocaleString()} {data.paidCount === 1 ? "payment" : "payments"}
              {channel === "platform"
                ? " through the platform"
                : channel === "outside"
                  ? " recorded as paid outside the platform"
                  : channel === "token"
                    ? " recorded as staff and test places"
                    : ", the platform and outside together"}
              {q ? ` for "${q}"` : ""}. Failed and refunded payments are not counted
              {channel === "token" ? "." : ", and staff and test places of $1 or less are left out."}
            </p>
          )}
          <div className="rounded-lg border border-ws-hairline bg-ws-surface overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Who paid</TableHead>
                  <TableHead>Program</TableHead>
                  <TableHead>How</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.orders.map((o) => (
                  <TableRow key={o.id} className="cursor-pointer" onClick={() => setSelectedId(o.id)}>
                    <TableCell>
                      <p className="font-medium truncate max-w-[220px]">{o.buyerName}</p>
                      <p className="text-xs text-muted-foreground truncate max-w-[220px]">{o.buyerEmail}</p>
                    </TableCell>
                    <TableCell>
                      <p className="truncate max-w-[220px]">{o.courseTitle}</p>
                      {o.packageKey && (
                        <p className="text-xs text-muted-foreground">{PACKAGE_LABEL[o.packageKey]}</p>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-ws-muted">
                      {/* Every row says which side it is on; the colour comes from the badge's status map. */}
                      <StatusBadge
                        status={o.channel === "platform" ? "paid" : "pending"}
                        label={o.channel === "platform" ? "Platform" : "Added by admin"}
                      />
                      <span className="mt-1 block text-xs">{howPaid(o)}</span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={o.status} />
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {money(o.amountMinor, o.currency)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {/* Outside payments all count from one day (Mr Greg, 2026-12-24); the record's own date stays visible. */}
                      {o.channel === "outside" ? (
                        <>
                          {OUTSIDE_COUNTED_FROM_LABEL}
                          <span className="block text-xs">Added {formatDateTime(o.createdAt)}</span>
                        </>
                      ) : (
                        formatDateTime(o.createdAt)
                      )}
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
        <DialogContent className="sm:max-w-2xl max-h-[85dvh] overflow-y-auto">
          {detail ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  {detail.courseTitle}
                  <StatusBadge status={detail.status} />
                </DialogTitle>
                <DialogDescription>
                  {detail.buyerName} · {detail.buyerEmail}{detail.packageKey ? ` · ${PACKAGE_LABEL[detail.packageKey]}` : ""}
                  {" · "}
                  {howPaid(detail)}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-ws-raised px-2.5 py-2">
                    <p className="text-muted-foreground text-[10px]">Amount</p>
                    <p className="font-semibold text-sm tabular-nums">
                      {money(detail.amountMinor, detail.currency)}
                    </p>
                  </div>
                  <div className="rounded-lg bg-ws-raised px-2.5 py-2">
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
                  <div className="rounded-lg border border-ws-hairline px-2.5 py-2 flex items-center justify-between">
                    <span className="text-muted-foreground">Instructor&apos;s share</span>
                    <span className="flex items-center gap-2">
                      {money(detail.earning.netMinor)}
                      <StatusBadge status={detail.earning.status} label={SHARE_LABEL[detail.earning.status]} />
                    </span>
                  </div>
                )}

                <div>
                  <p className="text-[10px] text-muted-foreground mb-1.5">Timeline</p>
                  <div className="space-y-1.5">
                    {detail.history.map((h, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-ws-brand mt-1 shrink-0" />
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
            className="text-xs min-h-16"
          />
          {refundError && <p className="text-xs text-ws-danger">{refundError}</p>}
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
      <p className="max-w-3xl text-sm text-ws-muted">
        The part of a platform payment that the automatic split set aside for the program&apos;s owner. It is part of
        the money already counted under Payments, not extra money coming in. &quot;Not paid out yet&quot; means it is
        still held and nobody has received it. Instructors are now paid from the Instructor pay page.
      </p>
      <FilterChips
        value={status}
        onChange={(v) => {
          setStatus(v)
          setPage(1)
        }}
        options={[
          { value: "all", label: "All" },
          { value: "pending", label: SHARE_LABEL.pending },
          { value: "cleared", label: SHARE_LABEL.cleared },
          { value: "reversed", label: SHARE_LABEL.reversed },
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
          <div className="rounded-lg border border-ws-hairline bg-ws-surface overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Instructor</TableHead>
                  <TableHead className="hidden md:table-cell">Course</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Their share</TableHead>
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
                      <StatusBadge status={e.status} label={SHARE_LABEL[e.status]} />
                    </TableCell>
                    <TableCell
                      className={`text-right font-semibold tabular-nums ${e.netMinor < 0 ? "text-ws-danger" : ""}`}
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
      <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4 space-y-2">
        <h3 className="text-sm font-semibold">Wallet reconciliation</h3>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Compares academy orders against the central wallet&apos;s charge records: missing
          charges, amount drift, refunded charges still granting access, and orphaned charges.
          This report is <span className="font-medium text-foreground">read-only</span> — to
          repair access drift, run{" "}
          <code className="text-[10px] bg-ws-raised px-1 py-0.5 rounded-xs">
            node scripts/reconcile-orders.mjs --heal
          </code>{" "}
          from ops.
        </p>
        <Button size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? "Checking against wallet…" : "Run report"}
        </Button>
      </div>

      {result && (
        <div className="rounded-lg border border-ws-hairline bg-ws-surface p-4 space-y-2">
          {result.error ? (
            <p className="text-xs text-ws-danger">{result.error}</p>
          ) : result.findings.length === 0 ? (
            <p className="text-xs text-ws-success font-medium">
              Clean — {result.checkedOrders} orders agree with the wallet service.
            </p>
          ) : (
            <>
              <p className="text-xs font-semibold">
                {result.findings.length} finding{result.findings.length === 1 ? "" : "s"} across{" "}
                {result.checkedOrders} orders
              </p>
              <div className="space-y-1.5">
                {result.findings.map((f, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs">
                    <span
                      className={`h-1.5 w-1.5 rounded-full mt-1.5 shrink-0 ${
                        f.severity === "error" ? "bg-ws-danger" : "bg-ws-rating"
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
  return (
    <>
      <Topbar variant="admin" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
        <PageHeader
          title="Payments"
          subline="Who paid, when and how. Instructor shares and the wallet check sit in the other tabs."
        />

        <Tabs defaultValue="orders">
          <TabsList>
            <TabsTrigger value="orders">Payments</TabsTrigger>
            <TabsTrigger value="earnings">Instructor shares</TabsTrigger>
            <TabsTrigger value="reconcile">Check against wallet</TabsTrigger>
          </TabsList>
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
