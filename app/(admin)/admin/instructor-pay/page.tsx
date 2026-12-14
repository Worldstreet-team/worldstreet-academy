"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { CircleDollarSign } from "@/components/icons"
import { Topbar } from "@/components/platform/topbar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge, formatDate, money } from "@/components/admin/shared"
import {
  adminDecideInstructorPayment,
  adminEnterInstructorPayment,
  adminGetInstructorPay,
  adminSetMarketplaceCommission,
  type InstructorPayRow,
  type InstructorPayView,
} from "@/lib/actions/admin-instructor-pay"

/*
 * Instructor pay (team, 2026-12-13). The Academy's instructors are paid what
 * was agreed with each of them: an admin enters the amount here, a super admin
 * who didn't enter it approves it, and it lands in the instructor's WorldStreet
 * wallet. Nothing on this page is worked out from sales. Below it, the
 * Academy's commission on marketplace sales, a super admin's setting.
 */

const QUERY_KEY = ["admin", "instructor-pay"] as const
const SECTION = "rounded-[20px] border border-ws-hairline bg-ws-surface p-5"
const NO_PROGRAM = "none"

const STATUS_LABEL: Record<InstructorPayRow["status"], string> = {
  awaiting_approval: "waiting",
  paid: "paid",
  declined: "declined",
}

function CommissionCard({ view, onSaved }: { view: InstructorPayView; onSaved: () => void }) {
  const [ownLink, setOwnLink] = React.useState(String(view.commission.ownLinkPercent))
  const [academySale, setAcademySale] = React.useState(String(view.commission.academySalePercent))
  const [message, setMessage] = React.useState<{ ok: boolean; text: string } | null>(null)

  const save = useMutation({
    mutationFn: () => adminSetMarketplaceCommission({ ownLinkPercent: Number(ownLink), academySalePercent: Number(academySale) }),
    onSuccess: (res) => {
      setMessage(res.success ? { ok: true, text: "Saved. New marketplace sales use it." } : { ok: false, text: res.error })
      if (res.success) onSaved()
    },
    onError: () => setMessage({ ok: false, text: "Couldn't save the commission" }),
  })

  const keeps = (value: string) => {
    const n = Number(value)
    return value !== "" && Number.isInteger(n) && n >= 0 && n <= 100 ? `The creator keeps ${100 - n}%.` : "Use a whole percent from 0 to 100."
  }
  const unchanged =
    Number(ownLink) === view.commission.ownLinkPercent && Number(academySale) === view.commission.academySalePercent

  return (
    <section aria-labelledby="commission-heading" className={SECTION}>
      <h2 id="commission-heading" className="text-sm font-semibold">
        Marketplace commission
      </h2>
      <p className="mt-1 text-[13px] text-ws-muted">
        The Academy&apos;s cut of each marketplace sale. The creator&apos;s share is worked out automatically from it. It
        applies to sales made after you save; earlier sales keep the rate they were booked at.
        {!view.superAdmin && " Only a super admin can change it."}
      </p>
      <form
        className="mt-4 grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          setMessage(null)
          save.mutate()
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="commission-own-link">Sale through the creator&apos;s own link (%)</Label>
          <Input
            id="commission-own-link"
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            step={1}
            disabled={!view.superAdmin}
            value={ownLink}
            onChange={(e) => setOwnLink(e.target.value)}
          />
          <p className="text-xs text-ws-subtle">{keeps(ownLink)}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commission-academy-sale">Sale the Academy or a partner makes (%)</Label>
          <Input
            id="commission-academy-sale"
            type="number"
            inputMode="numeric"
            min={view.commission.minAcademySalePercent}
            max={100}
            step={1}
            disabled={!view.superAdmin}
            value={academySale}
            onChange={(e) => setAcademySale(e.target.value)}
          />
          <p className="text-xs text-ws-subtle">
            {keeps(academySale)} At least {view.commission.minAcademySalePercent}%: a partner&apos;s commission comes out of
            it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          {view.superAdmin && (
            <Button type="submit" variant="outline" disabled={save.isPending || unchanged}>
              {save.isPending ? "Saving…" : "Save commission"}
            </Button>
          )}
          <p className="text-xs text-ws-subtle">
            {view.commission.updatedAt
              ? `Last changed ${formatDate(view.commission.updatedAt)}${view.commission.updatedBy ? ` by ${view.commission.updatedBy}` : ""}.`
              : "Never changed: these are the launch rates."}
          </p>
        </div>
        {message && (
          <p role={message.ok ? "status" : "alert"} className={`text-xs sm:col-span-2 ${message.ok ? "text-ws-success" : "text-ws-danger"}`}>
            {message.text}
          </p>
        )}
      </form>
    </section>
  )
}

export default function AdminInstructorPayPage() {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({ queryKey: QUERY_KEY, queryFn: () => adminGetInstructorPay() })
  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })
  const view = data?.success ? data.data : null

  const [open, setOpen] = React.useState(false)
  const [form, setForm] = React.useState({ instructorId: "", amount: "", note: "", courseId: NO_PROGRAM })
  const [formError, setFormError] = React.useState<string | null>(null)
  // The payment being approved or declined, and which.
  const [deciding, setDeciding] = React.useState<{ row: InstructorPayRow; approve: boolean } | null>(null)
  const [reason, setReason] = React.useState("")
  const [decideError, setDecideError] = React.useState<string | null>(null)

  const enter = useMutation({
    mutationFn: () =>
      adminEnterInstructorPayment({
        instructorId: form.instructorId,
        amount: form.amount,
        note: form.note,
        courseId: form.courseId === NO_PROGRAM ? null : form.courseId,
      }),
    onSuccess: (res) => {
      if (!res.success) {
        setFormError(res.error)
        return
      }
      setFormError(null)
      setOpen(false)
      void refresh()
    },
    onError: () => setFormError("Couldn't save the payment"),
  })

  const decide = useMutation({
    mutationFn: (input: { row: InstructorPayRow; approve: boolean }) =>
      adminDecideInstructorPayment({ paymentId: input.row.id, approve: input.approve, reason }),
    onSuccess: (res) => {
      if (!res.success) {
        setDecideError(res.error)
        void refresh()
        return
      }
      setDecideError(null)
      setDeciding(null)
      void refresh()
    },
    onError: () => setDecideError("Couldn't save the decision"),
  })

  const openForm = () => {
    setForm({ instructorId: "", amount: "", note: "", courseId: NO_PROGRAM })
    setFormError(null)
    setOpen(true)
  }

  const facultyItems = (view?.faculty ?? []).map((f) => ({ value: f.id, label: `${f.name} · ${f.email}` }))
  const programItems = [
    { value: NO_PROGRAM, label: "No single program" },
    ...(view?.programs ?? []).map((p) => ({ value: p.id, label: p.title })),
  ]

  return (
    <>
      <Topbar variant="admin" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
          <PageHeader
            title="Instructor pay"
            subline="Pay each Academy instructor what was agreed with them. You enter the amount; a super admin who didn't enter it approves it, and it goes to their WorldStreet wallet. Program sales no longer pay an instructor automatically."
            action={view ? <Button onClick={openForm}>Enter a payment</Button> : undefined}
          />

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-20 rounded-[20px]" />
              ))}
            </div>
          ) : !view ? (
            <p className="text-sm text-ws-danger">{data && !data.success ? data.error : "Couldn't load instructor pay"}</p>
          ) : (
            <>
              {!view.walletOn && (
                <p role="status" className="rounded-[20px] border border-ws-hairline bg-ws-surface px-4 py-3 text-sm text-ws-muted">
                  The WorldStreet wallet isn&apos;t connected here, so payments can be entered but none can be approved.
                </p>
              )}

              {view.rows.length === 0 ? (
                <EmptyState
                  icon={CircleDollarSign}
                  title="No payments yet"
                  description="Enter the first one with the button above. Nothing is paid until a super admin approves it."
                />
              ) : (
                <div className="space-y-2">
                  {view.rows.map((row) => (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center gap-3 rounded-[20px] border border-ws-hairline bg-ws-surface px-4 py-3.5"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-ws-primary">{row.instructor.name}</p>
                          <StatusBadge status={STATUS_LABEL[row.status]} />
                        </div>
                        <p className="text-sm text-ws-muted">
                          {row.note}
                          {row.courseTitle && <> · {row.courseTitle}</>}
                        </p>
                        <p className="text-xs text-ws-subtle">
                          Entered by {row.enteredBy} on {formatDate(row.createdAt)}
                          {row.decidedBy && row.decidedAt && (
                            <>
                              {" "}
                              · {row.status === "paid" ? "Approved" : "Declined"} by {row.decidedBy} on {formatDate(row.decidedAt)}
                            </>
                          )}
                          {row.status === "declined" && row.declineReason && <> · {row.declineReason}</>}
                          {row.blocked && <> · {row.blocked}</>}
                        </p>
                      </div>
                      <p className="shrink-0 text-base font-semibold tabular-nums text-ws-primary">{money(row.amountMinor)}</p>
                      {row.canDecide && (
                        <div className="flex shrink-0 gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setReason("")
                              setDecideError(null)
                              setDeciding({ row, approve: false })
                            }}
                          >
                            Decline
                          </Button>
                          <Button
                            size="sm"
                            disabled={!view.walletOn}
                            onClick={() => {
                              setReason("")
                              setDecideError(null)
                              setDeciding({ row, approve: true })
                            }}
                          >
                            Approve
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <CommissionCard key={view.commission.updatedAt ?? "default"} view={view} onSaved={() => void refresh()} />
            </>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={(next) => !enter.isPending && setOpen(next)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enter a payment</DialogTitle>
            <DialogDescription>
              No money moves yet. A super admin who isn&apos;t you approves it, then it goes to the instructor&apos;s
              WorldStreet wallet.
            </DialogDescription>
          </DialogHeader>
          <form
            id="instructor-pay-form"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              setFormError(null)
              enter.mutate()
            }}
          >
            <div className="space-y-1.5">
              <Label id="pay-instructor-label">Instructor</Label>
              <Select items={facultyItems} value={form.instructorId || null} onValueChange={(v) => setForm({ ...form, instructorId: (v as string | null) ?? "" })}>
                <SelectTrigger className="w-full" aria-labelledby="pay-instructor-label">
                  <SelectValue placeholder="Choose an instructor" />
                </SelectTrigger>
                <SelectContent>
                  {facultyItems.map((f) => (
                    <SelectItem key={f.value} value={f.value}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-amount">Amount (US dollars)</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="250.00"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-note">What it&apos;s for</Label>
              <Textarea
                id="pay-note"
                maxLength={300}
                placeholder="November classes"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
              <p className="text-xs text-ws-subtle">The instructor sees this beside the payment.</p>
            </div>
            <div className="space-y-1.5">
              <Label id="pay-program-label">Program (optional)</Label>
              <Select items={programItems} value={form.courseId} onValueChange={(v) => setForm({ ...form, courseId: (v as string | null) ?? NO_PROGRAM })}>
                <SelectTrigger className="w-full" aria-labelledby="pay-program-label">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {programItems.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </form>
          {formError && (
            <p role="alert" className="text-xs text-ws-danger">
              {formError}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={enter.isPending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              type="submit"
              form="instructor-pay-form"
              disabled={enter.isPending || !form.instructorId || !form.amount.trim() || form.note.trim().length < 3}
            >
              {enter.isPending ? "Saving…" : "Send for approval"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deciding !== null} onOpenChange={(next) => !next && !decide.isPending && setDeciding(null)}>
        <DialogContent>
          {deciding && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {deciding.approve
                    ? `Pay ${deciding.row.instructor.name} ${money(deciding.row.amountMinor)}?`
                    : `Decline ${money(deciding.row.amountMinor)} for ${deciding.row.instructor.name}?`}
                </DialogTitle>
                <DialogDescription>
                  {deciding.approve
                    ? `${money(deciding.row.amountMinor)} goes to their WorldStreet wallet straight away, for: ${deciding.row.note}. This can't be undone here.`
                    : "Nothing is paid. The admin who entered it can enter a corrected one."}
                </DialogDescription>
              </DialogHeader>
              {!deciding.approve && (
                <div className="space-y-1.5">
                  <Label htmlFor="pay-decline-reason">Reason</Label>
                  <Textarea id="pay-decline-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
              )}
              {decideError && (
                <p role="alert" className="text-xs text-ws-danger">
                  {decideError}
                </p>
              )}
              <DialogFooter>
                <Button variant="outline" size="sm" disabled={decide.isPending} onClick={() => setDeciding(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant={deciding.approve ? "default" : "destructive"}
                  disabled={decide.isPending || (!deciding.approve && reason.trim().length < 3)}
                  onClick={() => decide.mutate(deciding)}
                >
                  {decide.isPending ? "Saving…" : deciding.approve ? `Pay ${money(deciding.row.amountMinor)}` : "Decline"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
