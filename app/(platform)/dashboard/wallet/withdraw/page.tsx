"use client"
import { Landmark, ShieldCheck, Trash2, Plus } from "@/components/icons"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { PageHeader } from "@/components/ui/system"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

import {
  getMyWalletOverview,
  getNgnBanks,
  getMySavedBanks,
  verifyBankAction,
  addBankAction,
  deleteBankAction,
  withdrawNgn,
  startKycAction,
  syncKycAction,
} from "@/lib/actions/wallet"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { fmtMoney, NAIRA_FONT } from "@/components/wallet/shared"

/** A key for one withdrawal attempt; `crypto.randomUUID` is missing on some older phones. */
function newAttemptKey(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
  } catch {
    // fall through
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export default function WithdrawPage() {
  const queryClient = useQueryClient()
  // One key per withdrawal attempt (2026-11-12): a retry after a timeout or a dropped connection replays
  // the same withdrawal on the wallet instead of sending a second one. A new amount or bank, a success,
  // or the wallet's own refusal starts a new attempt.
  const attemptKeyRef = React.useRef<string | null>(null)

  const [amount, setAmount] = React.useState("")
  const [selectedBankId, setSelectedBankId] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null)

  // Add-bank dialog state
  const [addOpen, setAddOpen] = React.useState(false)
  const [bankSearch, setBankSearch] = React.useState("")
  const [chosenBank, setChosenBank] = React.useState<{ code: string; name: string } | null>(null)
  const [accountNumber, setAccountNumber] = React.useState("")
  const [verifiedName, setVerifiedName] = React.useState<string | null>(null)
  const [addError, setAddError] = React.useState<string | null>(null)

  // KYC state
  const [kycSessionId, setKycSessionId] = React.useState<string | null>(null)
  const [kycMsg, setKycMsg] = React.useState<string | null>(null)

  const { data: overview, isLoading } = useQuery({
    queryKey: queryKeys.walletOverview,
    queryFn: () => getMyWalletOverview(),
    staleTime: 15_000,
  })

  const { data: savedBanks = [], isLoading: banksLoading } = useQuery({
    queryKey: queryKeys.walletSavedBanks,
    queryFn: () => getMySavedBanks(),
  })

  const { data: directory = [] } = useQuery({
    queryKey: queryKeys.walletBanks,
    queryFn: () => getNgnBanks(),
    enabled: addOpen,
    staleTime: 3600_000,
  })

  // The whole ["wallet"] prefix — saved banks and the top bar's balance chip included.
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.wallet })
  }

  const verify = useMutation({
    mutationFn: () => verifyBankAction(chosenBank!.code, chosenBank!.name, accountNumber),
    onSuccess: (res) => {
      if (!res.success) setAddError(res.error)
      else {
        setAddError(null)
        setVerifiedName(res.accountName)
      }
    },
  })

  const addBank = useMutation({
    mutationFn: () =>
      addBankAction({
        bankCode: chosenBank!.code,
        bankName: chosenBank!.name,
        accountNumber,
        accountName: verifiedName!,
      }),
    onSuccess: (res) => {
      if (!res.success) setAddError(res.error)
      else {
        setAddOpen(false)
        setChosenBank(null)
        setAccountNumber("")
        setVerifiedName(null)
        setAddError(null)
        invalidate()
      }
    },
  })

  const removeBank = useMutation({
    mutationFn: (bankId: string) => deleteBankAction(bankId),
    onSuccess: () => invalidate(),
  })

  const withdraw = useMutation({
    mutationFn: () => {
      attemptKeyRef.current ??= newAttemptKey()
      return withdrawNgn(amount, selectedBankId!, attemptKeyRef.current)
    },
    onSuccess: (res) => {
      // Settled, or refused outright: the next press is a new withdrawal. Unconfirmed keeps the key.
      if (res.success || !("unconfirmed" in res && res.unconfirmed)) attemptKeyRef.current = null
      if (!res.success) {
        setError(res.error === "kyc_required" ? "kyc_required" : res.error)
        setSuccessMsg(null)
      } else {
        setError(null)
        setAmount("")
        setSuccessMsg(
          `Withdrawal on its way — transfer fee ${fmtMoney(res.feeMinor, "NGN")} applies on top.`
        )
        invalidate()
      }
    },
    // The request itself failed (a dropped connection): the key is kept, so pressing again is safe.
    onError: () => {
      setError("We couldn't reach the Academy to confirm the withdrawal. Check your connection, then try again: it won't be sent twice.")
      setSuccessMsg(null)
    },
  })

  const startKyc = useMutation({
    mutationFn: () => startKycAction(),
    onSuccess: (res) => {
      if (!res.success) setKycMsg(res.error ?? "Could not start verification")
      else if (res.alreadyVerified) {
        setKycMsg(null)
        invalidate()
      } else if (res.verificationUrl) {
        setKycSessionId(res.sessionId)
        window.open(res.verificationUrl, "_blank", "noopener")
      }
    },
  })

  const syncKyc = useMutation({
    mutationFn: () => syncKycAction(kycSessionId!),
    onSuccess: (res) => {
      if (!res.success) setKycMsg(res.error)
      else if (res.verification.verified) {
        setKycMsg(null)
        setKycSessionId(null)
        setError(null)
        invalidate()
      } else {
        setKycMsg("Verification not confirmed yet — finish the flow in the other tab, then check again.")
      }
    },
  })

  const kyc = overview?.kyc
  const kycBlocked = error === "kyc_required" || (kyc && !kyc.verified)
  const filteredDirectory = bankSearch
    ? directory.filter((b) => b.name.toLowerCase().includes(bankSearch.toLowerCase()))
    : directory

  return (
    <>
      <Topbar />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:px-8 md:pb-12 md:pt-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 *:max-w-md">
          <PageHeader
            title="Withdraw"
            subtitle="Send your NGN balance to any Nigerian bank account."
            back="/dashboard/wallet"
          />

          {isLoading ? (
            <Skeleton className="h-36 rounded-lg" />
          ) : (
            <section className="rounded-card border border-line-subtle bg-surface-elevated p-6">
              <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-muted">
                Available to withdraw
              </p>
              <p
                className="mt-2 font-display text-40 font-semibold tabular-nums tracking-[-0.02em] text-fg"
                style={NAIRA_FONT.display}
              >
                {fmtMoney(overview?.ngn?.availableMinor ?? 0, "NGN")}
              </p>
              <div className="mt-5 flex items-center justify-between gap-4 border-t border-line-subtle pt-4 text-[13px]">
                <span className="text-fg-muted">USD balance · payouts coming soon</span>
                <span className="font-semibold tabular-nums text-fg">
                  {fmtMoney(overview?.usd?.availableMinor ?? 0, "USD")}
                </span>
              </div>
            </section>
          )}

          {/* KYC gate */}
          {kycBlocked && (
            <section className="rounded-card border border-line-subtle bg-surface-elevated p-5">
              <div className="flex items-center gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-hover">
                  <ShieldCheck size={18} strokeWidth={2} className="text-brand-text" aria-hidden />
                </div>
                <div className="min-w-0">
                  <p className="text-[14px] font-medium text-fg">
                    Identity verification required for withdrawals
                  </p>
                  <p className="text-[13px] text-fg-muted">
                    One-time check with a government ID (~2 minutes), powered by Didit.
                  </p>
                </div>
              </div>
              {kycMsg && <p className="mt-2 text-[13px] text-brand-text">{kycMsg}</p>}
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  disabled={startKyc.isPending}
                  onClick={() => startKyc.mutate()}
                  className="h-9 rounded-sm border border-line-subtle px-4 text-[13px] font-semibold text-fg transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
                >
                  {startKyc.isPending ? "Starting…" : kyc?.status === "in_progress" ? "Resume verification" : "Verify identity"}
                </button>
                {kycSessionId && (
                  <button
                    type="button"
                    disabled={syncKyc.isPending}
                    onClick={() => syncKyc.mutate()}
                    className="h-9 rounded-sm px-4 text-[13px] font-medium text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover hover:text-fg disabled:pointer-events-none disabled:opacity-50"
                  >
                    {syncKyc.isPending ? "Checking…" : "I've finished — check status"}
                  </button>
                )}
              </div>
            </section>
          )}

          {/* Banks */}
          <section className="rounded-card border border-line-subtle bg-surface-elevated p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-fg">Destination bank</h2>
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-subtle px-3 text-12 font-medium text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover hover:text-fg"
              >
                <Plus size={13} strokeWidth={2} aria-hidden />
                Add bank
              </button>
            </div>
            {banksLoading ? (
              <Skeleton className="mt-3 h-14 rounded-md" />
            ) : savedBanks.length === 0 ? (
              <p className="py-8 text-center text-[13px] text-fg-muted">
                No saved banks yet — add the account you want to receive payouts on.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {savedBanks.map((b) => (
                  <div
                    key={b.id}
                    className={`flex min-h-14 cursor-pointer items-center gap-3.5 rounded-md border px-3.5 py-2.5 transition-colors duration-[var(--ws-duration-fast)] ${
                      selectedBankId === b.id
                        ? "border-brand-solid bg-brand-bg-subtle"
                        : "border-line-subtle hover:bg-surface-hover/60"
                    }`}
                    onClick={() => {
                      if (selectedBankId !== b.id) attemptKeyRef.current = null
                      setSelectedBankId(b.id)
                    }}
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-hover">
                      <Landmark size={17} strokeWidth={2} className="text-fg-muted" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium text-fg">{b.accountName}</p>
                      <p className="text-[13px] tabular-nums text-fg-muted">
                        {b.bankName} · ····{b.accountNumber.slice(-4)}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Remove bank"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover hover:text-error-text"
                      onClick={(e) => {
                        e.stopPropagation()
                        removeBank.mutate(b.id)
                      }}
                    >
                      <Trash2 size={14} strokeWidth={2} aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Amount + submit */}
          <section className="space-y-5 rounded-card border border-line-subtle bg-surface-elevated p-6">
            <div className="space-y-4">
              <label
                htmlFor="withdraw-amount"
                className="block text-center text-[11px] font-medium uppercase tracking-[0.08em] text-fg-muted"
              >
                Amount (NGN)
              </label>
              <div className="flex items-baseline justify-center gap-1">
                <span className="font-display text-24 font-medium text-fg-muted" style={NAIRA_FONT.display}>₦</span>
                <input
                  id="withdraw-amount"
                  inputMode="numeric"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value.replace(/[^0-9]/g, ""))
                    attemptKeyRef.current = null
                  }}
                  placeholder="0"
                  size={Math.max(amount.length, 4)}
                  className="min-w-0 bg-transparent text-center font-display text-40 font-semibold tabular-nums text-fg outline-none [field-sizing:content] placeholder:text-fg-muted"
                />
              </div>
              <p className="text-center text-12 text-fg-muted">
                The recipient gets the full amount; the bank transfer fee is charged on top of it.
              </p>
            </div>
            {error && error !== "kyc_required" && (
              <p className="text-center text-[13px] text-error-text">{error}</p>
            )}
            {successMsg && (
              <p className="text-center text-[13px] text-success-text" style={NAIRA_FONT.sans}>
                {successMsg}
              </p>
            )}
            <button
              type="button"
              disabled={!amount || !selectedBankId || withdraw.isPending}
              onClick={() => withdraw.mutate()}
              className="h-[52px] w-full rounded-sm bg-brand-solid text-[15px] font-semibold text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
            >
              {withdraw.isPending ? "Sending…" : "Withdraw"}
            </button>
          </section>
        </div>
      </div>

      {/* Add bank dialog */}
      <Dialog open={addOpen} onOpenChange={(o) => { setAddOpen(o); if (!o) { setChosenBank(null); setVerifiedName(null); setAddError(null) } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add a bank account</DialogTitle>
            <DialogDescription>
              We verify the account name with the bank before saving.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Bank picker */}
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-fg">Bank</label>
              {chosenBank ? (
                <div className="flex items-center justify-between rounded-md border border-line-subtle px-3.5 py-2.5">
                  <span className="text-[13px] font-medium text-fg">{chosenBank.name}</span>
                  <Button size="xs" variant="ghost" onClick={() => { setChosenBank(null); setVerifiedName(null) }}>
                    Change
                  </Button>
                </div>
              ) : (
                <>
                  <Input
                    value={bankSearch}
                    onChange={(e) => setBankSearch(e.target.value)}
                    placeholder="Search banks…"
                  />
                  <div className="max-h-40 divide-y divide-line-subtle overflow-y-auto rounded-md border border-line-subtle">
                    {filteredDirectory.slice(0, 40).map((b) => (
                      <button
                        key={`${b.code}-${b.name}`}
                        type="button"
                        className="w-full px-3.5 py-2.5 text-left text-[13px] text-fg transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover"
                        onClick={() => setChosenBank({ code: b.code, name: b.name })}
                      >
                        {b.name}
                      </button>
                    ))}
                    {filteredDirectory.length === 0 && (
                      <p className="px-3 py-4 text-center text-[13px] text-fg-muted">
                        {directory.length === 0 ? "Loading banks…" : "No match"}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Account number */}
            <div className="space-y-1.5">
              <label className="text-[13px] font-medium text-fg">Account number</label>
              <Input
                inputMode="numeric"
                maxLength={10}
                value={accountNumber}
                onChange={(e) => {
                  setAccountNumber(e.target.value.replace(/[^0-9]/g, ""))
                  setVerifiedName(null)
                }}
                placeholder="0123456789"
                className="tabular-nums"
              />
            </div>

            {verifiedName && (
              <div className="rounded-md border border-success-border bg-success-bg-subtle px-3.5 py-2.5">
                <p className="text-[13px] font-semibold text-success-text">{verifiedName}</p>
                <p className="text-12 text-fg-muted">Account name confirmed by the bank</p>
              </div>
            )}
            {addError && <p className="text-[13px] text-error-text">{addError}</p>}
          </div>

          <DialogFooter>
            {!verifiedName ? (
              <Button
                size="sm"
                disabled={!chosenBank || accountNumber.length !== 10 || verify.isPending}
                onClick={() => verify.mutate()}
              >
                {verify.isPending ? "Verifying…" : "Verify account"}
              </Button>
            ) : (
              <Button size="sm" disabled={addBank.isPending} onClick={() => addBank.mutate()}>
                {addBank.isPending ? "Saving…" : "Save bank"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
