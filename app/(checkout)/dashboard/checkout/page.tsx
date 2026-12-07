import { ReceiptTextIcon } from "@/components/icons"
import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"

import { getCachedUser } from "@/lib/auth/cached"
import { checkEnrollment, getUpgradeOptions } from "@/lib/actions/enrollments"
import { getMyWalletBalance } from "@/lib/actions/wallet"
import { getEspeeCheckoutState } from "@/lib/actions/manual-payments"
import { fetchProgramById } from "@/lib/actions/student"
import { fetchProgramCurriculum } from "@/lib/actions/program-page"
import { PACKAGE_RANK, isPackageKey } from "@/lib/entitlements"
import { referralCookieCode, referrerFor } from "@/lib/referrals"
import { maskedName } from "@/lib/masked-name"
import { courseAvailability, type CourseStatus } from "@/lib/types/course"
import { CheckoutView, type CheckoutFacts, type CheckoutUpgrade } from "@/components/checkout/checkout-view"

export const metadata: Metadata = {
  title: "Checkout",
  robots: { index: false, follow: false },
}

type Search = { courseId?: string | string[]; package?: string | string[] }

/**
 * `/dashboard/checkout?courseId=<id>&package=<key>` — the last step of
 * Homepage → School → Program → Package → Checkout (blueprint §18).
 *
 * Everything that can be settled before the buyer acts is settled here, on
 * the server, so the page never renders a choice that belongs elsewhere:
 *   · already enrolled → the confirmation page, unless `package` is a higher
 *     plan their place can move to: then the order is that upgrade, at the
 *     difference (2026-11-12, Owen);
 *   · not live yet → the program page (its scheduling CTA is the right door);
 *   · a multi-package program without a valid `package` → the program page's
 *     package chooser, where the choice now lives (a single-price program
 *     needs no package);
 *   · otherwise the order, with the wallet balance already read — and, when
 *     ESPEE is on (owner meeting 2026-10-03), the ESPEE details and any proof
 *     of the buyer's for this program that is already under review — and who
 *     invited the buyer, when their link or account names someone.
 */
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams
  // Only a well-formed id reaches the database; anything else is "not found".
  const courseId = typeof params.courseId === "string" && /^[a-f0-9]{24}$/i.test(params.courseId) ? params.courseId : null
  const packageParam = typeof params.package === "string" ? params.package : null

  // The layout redirects a signed-out visitor; this only narrows the type.
  const user = await getCachedUser()
  if (!user) return null

  const [program, enrollment] = courseId
    ? await Promise.all([fetchProgramById(courseId), checkEnrollment(user.id, courseId)])
    : [null, null]
  // 2026-11-12 (buyer QA): a learner who holds a place on a program that has since been hidden from the
  // website kept getting "This order isn't available… Browse programs" from an old checkout link, as if
  // their place were gone. Their program still opens for them, so they go there instead.
  if (!program && courseId && enrollment?.isEnrolled) redirect(`/dashboard/courses/${courseId}`)
  if (!program || !enrollment) return <ProgramNotFound />

  // if (enrollment.isEnrolled) redirect(`/dashboard/checkout/success?courseId=${program.id}`)
  // 2026-11-12: an enrolled learner choosing a higher plan is upgrading. The
  // difference is worked out on the server; a place that can't move to that
  // plan still goes to its confirmation, so no upgrade is ever offered to it.
  let upgrade: CheckoutUpgrade | null = null
  if (enrollment.isEnrolled) {
    const options = isPackageKey(packageParam) ? await getUpgradeOptions(program.id) : null
    const option = options?.options.find((o) => o.key === packageParam) ?? null
    if (!options || !option) redirect(`/dashboard/checkout/success?courseId=${program.id}`)
    upgrade = {
      fromKey: options.current.key,
      priceMinor: option.priceMinor,
      paidMinor: options.paidMinor,
      upgradeMinor: option.upgradeMinor,
    }
  }

  if (courseAvailability({ status: program.status as CourseStatus, availableAt: program.availableAt }) === "coming_soon") {
    redirect(`/programs/${program.slug}`)
  }

  const selected =
    program.packages.length === 1
      ? program.packages[0]
      : (program.packages.find((p) => p.key === packageParam) ?? null)
  if (!selected) redirect(`/programs/${program.slug}#packages`)

  const [wallet, curriculum, espee, inviter] = await Promise.all([
    getMyWalletBalance(),
    fetchProgramCurriculum(program.id),
    getEspeeCheckoutState(program.id),
    invitedByName(user.id),
  ])

  // A lesson's `tier` is set only when it sits above the program's cheapest
  // tier; the chosen package opens it when its rank reaches that tier.
  const open = curriculum.filter((l) => !l.tier || PACKAGE_RANK[l.tier] <= PACKAGE_RANK[selected.key])
  const facts: CheckoutFacts = {
    lessons: curriculum.length,
    openLessons: open.length,
    openVideoSec: open.reduce((sum, l) => sum + (l.durationSec ?? 0), 0),
  }

  return (
    <CheckoutView
      program={program}
      packageKey={selected.key}
      wallet={wallet}
      facts={facts}
      reservedSeat={enrollment.status === "pre_enrolled"}
      espee={espee}
      inviter={inviter}
      upgrade={upgrade}
    />
  )
}

/**
 * Who this purchase will be credited to (owner, 2026-10-05) — the code in the
 * buyer's `wsa_ref` cookie, else their account's `referredBy` — as
 * "First L.", never an email. Null when nobody, or when it can't be read.
 */
async function invitedByName(buyerId: string): Promise<string | null> {
  try {
    const referrer = await referrerFor(buyerId, await referralCookieCode())
    return referrer ? maskedName(referrer.firstName, referrer.lastName) : null
  } catch (error) {
    console.error("Checkout referrer lookup error:", error)
    return null
  }
}

function ProgramNotFound() {
  return (
    <div className="flex flex-1 items-center justify-center px-4 py-24">
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-surface-elevated text-fg-muted">
          <ReceiptTextIcon size={20} aria-hidden />
        </span>
        <h1 className="mt-5 font-display text-[22px] font-semibold tracking-[-0.015em] text-fg">
          This order isn&apos;t available
        </h1>
        <p className="mt-2 text-[14px] leading-[1.625] text-fg-muted">
          The program in this link couldn&apos;t be found, or it isn&apos;t open for enrollment. Nothing has been charged.
        </p>
        <Link
          href="/programs"
          className="mt-6 flex h-11 items-center justify-center rounded-full bg-brand-solid px-6 text-[14px] font-semibold text-brand-on-solid transition-colors duration-[var(--ws-duration-fast)] hover:bg-brand-solid/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/40 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          Browse programs
        </Link>
      </div>
    </div>
  )
}
