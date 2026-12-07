"use client"
import { LoaderCircleIcon, LockKeyholeIcon, RefreshCwIcon } from "@/components/icons"

import * as React from "react"
import { AnimatePresence, motion } from "motion/react"

import { cn } from "@/lib/utils"
import { EASE_LUX, EASE_STANDARD } from "@/components/marketing/motion/ease"
import { useMotionOK } from "@/components/marketing/motion/bus"
import { centsUsd } from "@/components/checkout/order-lines"

/** Where a pay button stands: waiting for the buyer, waiting for the wallet, or done. */
export type PayPhase = "idle" | "processing" | "success"

/**
 * A state that arrives after a click (a declined debit, a refreshed balance)
 * opens on its height instead of shoving the button down in one frame. What
 * is already true on arrival renders in place — no entrance on page load.
 */
export function Appear({ show, children }: { show: boolean; children: React.ReactNode }) {
  const ok = useMotionOK()
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: ok ? 0.32 : 0, ease: EASE_LUX }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * The gold pay button and its three states. The label travels: idle slides
 * out upward as "Confirming payment…" rises in, and a confirmed debit turns
 * the button to the success chip with a drawn check — the state the buyer
 * sees while the success page loads.
 */
export function PayButton({
  id,
  phase,
  label,
  paid,
  onClick,
}: {
  id: string
  phase: PayPhase
  label: string
  /** A paid order carries the lock; a free enrolment has nothing to secure. */
  paid: boolean
  onClick: () => void
}) {
  const ok = useMotionOK()
  const t = { duration: ok ? 0.26 : 0, ease: EASE_STANDARD }
  return (
    <button
      id={id}
      type="button"
      onClick={onClick}
      disabled={phase !== "idle"}
      aria-live="polite"
      className={cn(
        "relative flex h-[52px] w-full items-center justify-center overflow-hidden rounded-full text-[15px] font-semibold transition-colors duration-[var(--ws-duration-slow)] ease-[var(--ease-standard)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
        phase === "success"
          ? "bg-gain-bg-subtle text-gain-text focus-visible:ring-gain-default/40"
          : "bg-brand-solid text-brand-on-solid focus-visible:ring-brand-solid/40",
        phase === "idle" && "hover:bg-brand-solid/90 active:translate-y-px",
        phase === "processing" && "cursor-progress"
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={phase}
          initial={{ y: 18, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -18, opacity: 0 }}
          transition={t}
          className="inline-flex items-center gap-2"
        >
          {phase === "processing" ? (
            <>
              <LoaderCircleIcon size={17} className="animate-spin" aria-hidden />
              Confirming payment…
            </>
          ) : phase === "success" ? (
            <>
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
                <motion.path
                  d="M3.5 9.5 7.5 13.5 14.5 5"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: ok ? 0 : 1 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: ok ? 0.32 : 0, delay: ok ? 0.12 : 0, ease: EASE_LUX }}
                />
              </svg>
              Payment confirmed
            </>
          ) : (
            <>
              {paid && <LockKeyholeIcon size={16} aria-hidden />}
              {label}
            </>
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  )
}

export function ShortfallPanel({
  shortfallMinor,
  balanceMinor,
  priceMinor,
  refreshing,
  onRefresh,
  fundsOnHub = false,
  fundingOpened = false,
}: {
  shortfallMinor: number
  balanceMinor: number
  priceMinor: number
  refreshing: boolean
  onRefresh: () => void
  /** Money is added on the WorldStreet dashboard, in another tab (since 2026-11-12). */
  fundsOnHub?: boolean
  /** The learner has opened it. */
  fundingOpened?: boolean
}) {
  const covered = priceMinor > 0 ? Math.min(1, Math.max(0, balanceMinor / priceMinor)) : 0
  return (
    <div role="status" className="mt-5 rounded-[14px] bg-warning-bg-subtle p-4">
      <p className="text-[14px] font-semibold text-warning-text">You&apos;re {centsUsd(shortfallMinor)} short</p>
      {fundsOnHub ? (
        // Programs are paid in dollars; the dashboard's Add money credits the Dollar Account (card or naira transfer).
        <p className="mt-1 text-[13px] leading-[1.625] text-fg-muted">
          Your wallet holds {centsUsd(balanceMinor)} of the {centsUsd(priceMinor)} this order costs. Add money to your
          Dollar Account on your WorldStreet dashboard, then come back to this tab to pay. Your order stays right here.
        </p>
      ) : (
        <p className="mt-1 text-[13px] leading-[1.625] text-fg-muted">
          Your wallet holds {centsUsd(balanceMinor)} of the {centsUsd(priceMinor)} this order costs. Top up and come
          back — your order stays right here.
        </p>
      )}
      {fundsOnHub && fundingOpened && (
        <p className="mt-2 text-[13px] font-medium text-fg">
          Your WorldStreet dashboard opened in a new tab. Once the money is in, come back here and your balance
          updates by itself.
        </p>
      )}
      {/* How much of the price the balance covers. */}
      <div
        role="meter"
        aria-label="Balance toward this order"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(covered * 100)}
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-default"
      >
        <div className="h-full origin-left rounded-full bg-warning-solid" style={{ transform: `scaleX(${covered})` }} />
      </div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        className="mt-3 inline-flex items-center gap-1.5 rounded-full py-1 text-[13px] font-medium text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/40 disabled:cursor-default"
      >
        <RefreshCwIcon size={13} className={cn(refreshing && "animate-spin")} aria-hidden />
        {refreshing ? "Checking your balance…" : "Already topped up? Refresh balance"}
      </button>
    </div>
  )
}
