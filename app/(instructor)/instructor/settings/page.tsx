import { Topbar } from "@/components/platform/topbar"
import { PageHeader } from "@/components/shared/page-header"
import { getMySignature } from "@/lib/actions/signature"
import { getMyInstructorEarnings } from "@/lib/actions/earnings"
import { getCurrentUser } from "@/lib/auth"
import { MARKETPLACE_SHARE_ACADEMY, MARKETPLACE_SHARE_OWN_LINK } from "@/lib/db/models"
import { sellerSplitNote } from "@/lib/marketplace"
import { formatMinor } from "@/lib/teaching-home"
import { InstructorProfileClient } from "./instructor-profile-client"

export default async function InstructorSettingsPage() {
  const [currentSignature, currentUser, earnings] = await Promise.all([
    getMySignature(),
    getCurrentUser(),
    getMyInstructorEarnings(),
  ])
  // An approved marketplace seller (no faculty role) earns on the marketplace split.
  const seller = currentUser?.role === "USER"

  return (
    <>
      <Topbar title="Settings" variant="instructor" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-2xl space-y-8">
          <PageHeader
            title={seller ? "Settings" : "Instructor Settings"}
            subline={seller ? "Your Marketplace Creator profile and earnings." : "Update your instructor profile and preferences."}
          />

          <InstructorProfileClient
            user={currentUser}
            currentSignatureUrl={currentSignature}
          />

          <div className="rounded-lg border border-line-subtle bg-surface-elevated p-6">
            <h2 className="text-14 font-semibold text-fg">Earnings & Payout</h2>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-md border border-line-subtle bg-surface-hover/50 p-3">
                <p className="text-[11px] text-fg-muted">In your Worldstreet wallet</p>
                <p className="mt-1 font-display text-16 font-semibold tabular-nums text-fg">
                  {/* 2026-11-12: the Earnings page's format ("$6,187.15", not "$6187.15"). */}
                  {/* ${((earnings?.clearedMinor ?? 0) / 100).toFixed(2)} */}
                  {formatMinor(earnings?.clearedMinor ?? 0)}
                </p>
              </div>
              <div className="rounded-md border border-line-subtle bg-surface-hover/50 p-3">
                <p className="text-[11px] text-fg-muted">Clearing (7-day window)</p>
                <p className="mt-1 font-display text-16 font-semibold tabular-nums text-fg">
                  {/* ${((earnings?.pendingMinor ?? 0) / 100).toFixed(2)} */}
                  {formatMinor(earnings?.pendingMinor ?? 0)}
                </p>
              </div>
            </div>
            <p className="mt-4 border-t border-line-subtle pt-4 text-[11px] leading-[1.625] text-fg-muted">
              {seller
                ? `${sellerSplitNote(MARKETPLACE_SHARE_OWN_LINK, MARKETPLACE_SHARE_ACADEMY)} `
                : "You keep an 85% share of every sale. "}
              Earnings clear into your central Worldstreet
              wallet balance {earnings?.clearingDays ?? 7} days after each sale (refund
              protection). Withdrawals — and the identity verification they require — happen on
              the Worldstreet dashboard, not in the Academy.
            </p>
            <a
              href={earnings?.withdrawUrl ?? "https://dashboard.worldstreetgold.com/withdraw"}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex h-10 w-full items-center justify-center rounded-full border border-line-subtle bg-transparent px-3 text-14 font-medium text-fg transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover"
            >
              Withdraw from your wallet →
            </a>
          </div>
        </div>
      </div>
    </>
  )
}
