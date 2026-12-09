import Link from "next/link"
import { headers } from "next/headers"
// import { Button } from "@/components/ui/button" — only the Sign in button used it (commented out 2026-11-12)
import { ThemeToggle } from "@/components/theme-toggle"
import { MarketingMobileNav, type MarketingNavLink } from "@/components/marketing/mobile-nav"
import { NavbarShell } from "@/components/marketing/navbar-shell"
import { PlatformDots } from "@/components/marketing/platform-dots"
import { BrandLockup } from "@/components/shared/brand-lockup"
import { NavSearch } from "@/components/marketing/nav-search"
import { SchoolsMenu, type SchoolCounts } from "@/components/marketing/schools-menu"
import { getCurrentUser } from "@/lib/auth/actions"
import { loginUrl, /* registerUrl, */ safeReturnPath } from "@/lib/auth/login-url"
import { fetchBrowseCourses } from "@/lib/actions/student"
import { countProgramsBySchool } from "@/lib/schools"
import { needsSchoolChoice } from "@/lib/start-gate"
import { getStartGateState } from "@/lib/start-gate-state"
import { getSellerStatus } from "@/lib/seller"
import { MARKETPLACE_OPEN, SELLER_HOME } from "@/lib/marketplace"
import { BRAND } from "@/lib/brand"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"

/**
 * A new account comes back to the schools with the gate's notice
 * (`?start=1`: "Next, choose your program"), so "Join WMA" is one path:
 * a WorldStreet account on worldstreetgold.com, then a program, then payment.
 * Sent with its return address, the hub also says "Coming from Academy"
 * and offers "Back to Academy" (2026-11-11 audit: without it, a new account
 * was left on the hub). `registerUrl` mirrors the pk_test_ switch.
 */
// Join WMA opens the WorldStreet sign-in page instead (Owen, 2026-11-12): one button, no separate Sign in.
// Someone new picks "Create an account" there, which keeps the way back. Kept commented:
// const REGISTER_URL = registerUrl("/schools?start=1")

const barLinkClass =
  "inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-14 font-medium xl:px-3 text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-strong hover:text-fg"

/**
 * The bar's one gold button: "Join WMA" for guests, "Go to dashboard" once
 * signed in. Below 360px the lockup, the button and the menu need ~300px of a
 * 272px row, so the button yields to the sheet (which carries the same path)
 * rather than pushing the menu off-screen.
 */
const primaryClass =
  "inline-flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-brand-solid px-3.5 text-[13px] font-semibold text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90 max-[359px]:hidden sm:h-10 sm:px-5 sm:text-14"

/** Signed in, a phone under 400px has no room for the CTA beside the avatar and the menu; both lead the same way. */
const signedInPrimary = cn(primaryClass, "max-[399px]:hidden")

export async function Navbar({ showFaculty }: { showFaculty: boolean }) {
  // Server-side auth check: signed-in users get one gold path back into the
  // app; guests get the acquisition pair. "My Learning" is signed-in only —
  // for a guest it would just bounce through the login wall.
  const [user, published, h] = await Promise.all([getCurrentUser(), fetchBrowseCourses(), headers()])
  // Sign in returns to the page it was pressed on (middleware forwards the
  // path and query); from the homepage, to the dashboard, which the gate turns
  // into the schools for anyone who hasn't paid yet. `loginUrl` mirrors the
  // pk_test_ switch.
  const here = safeReturnPath(`${h.get("x-next-pathname") ?? ""}${h.get("x-next-search") ?? ""}`)
  const loginHref = loginUrl(here === "/" ? "/dashboard" : here)
  const isInstructor = user && (user.role === "INSTRUCTOR" || user.role === "ADMIN")
  // An approved marketplace seller's way back to their courses (owner, 2026-10-05).
  const isSeller = Boolean(user && user.role === "USER" && (await getSellerStatus(user.id)) === "approved")
  // A learner the gate would bounce (no paid enrollment — owner meeting
  // 2026-10-03) gets "Join WMA" (to /schools) instead of a dashboard link that loops
  // back to /schools, or "Payment status" while an ESPEE proof of theirs is
  // under review. Fails open like the gate: unreadable state shows the dashboard.
  const gate = user && user.role === "USER" ? await getStartGateState(user.id).catch(() => null) : null
  const gated = Boolean(
    user &&
      gate &&
      needsSchoolChoice({ role: user.role, instructorStatus: user.instructorStatus, pathname: "/dashboard", ...gate })
  )

  // fetchBrowseCourses swallows its errors into []: an empty catalogue shows
  // no counts at all rather than seven "Coming soon"s that may be false.
  const counts: SchoolCounts = published.length > 0 ? countProgramsBySchool(published) : null

  // Below lg every destination lives in the sheet (in journey order, spec
  // §17); "How it works" is a landing anchor, so it lives only there. Cohorts
  // and the two ways to teach follow the corrections brief's menu (§3,
  // 2026-10-28): anyone sells at /sell. Staff tutor hiring is a job, posted
  // on /careers from the footer, never in this menu (owner, 2026-11-05). The
  // Marketplace (while MARKETPLACE_OPEN is off) and the Opportunity Hub are
  // Coming soon (owner voice note, 2026-11-02): listed with a chip, linking
  // to their Coming soon pages, and nobody is invited to sell yet.
  const sheetLinks: MarketingNavLink[] = [
    { href: "/academy", label: "The Academy" },
    { href: "/schools", label: "All schools" },
    { href: "/programs", label: "All programs" },
    { href: "/calendar", label: "Cohorts" },
    { href: "/new-economy", label: "New Economy" },
    ...(showFaculty ? [{ href: "/faculty", label: "Faculty" }] : []),
    { href: "/#how-it-works", label: "How it works" },
    { href: "/marketplace", label: "Marketplace", soon: !MARKETPLACE_OPEN },
    { href: "/opportunity-hub", label: "Opportunity Hub", soon: true },
    ...(MARKETPLACE_OPEN ? [{ href: "/sell", label: "Sell on the marketplace" }] : []),
    ...(user && !gated ? [{ href: "/dashboard", label: "My Learning" }] : []),
    ...(isInstructor ? [{ href: "/instructor", label: "Instructor Dashboard" }] : []),
    ...(isSeller ? [{ href: SELLER_HOME, label: "Creator area" }] : []),
  ]
  const sheetActions: MarketingNavLink[] = user
    ? []
    : [
        // One button (Owen, 2026-11-12). Was: Sign in (loginHref), then Join WMA (REGISTER_URL).
        { href: loginHref, label: "Join WMA", external: true },
      ]

  return (
    // Marketplace header: lockup · Explore schools · search · links · theme ·
    // Sign in · the green CTA. A solid bar — see NavbarShell.
    <NavbarShell>
      {/* min-w-0 + truncate: under ~390px the lockup's words give way, never the dots or the CTA. */}
      <Link href="/" aria-label="Academy home" className="mr-auto flex min-h-11 min-w-0 items-center md:mr-1">
        <BrandLockup truncate />
      </Link>

      <SchoolsMenu counts={counts} className="hidden md:inline-flex" />
      <NavSearch className="hidden min-w-0 max-w-md flex-1 md:block" />

      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 md:ml-auto">
        {/* Text links from lg: The Academy, Programs and — once it opens
            (MARKETPLACE_OPEN) — the Marketplace (owner 2026-10-03). While it
            is Coming soon it and the Opportunity Hub sit under "Coming soon"
            in Explore schools instead: the bar has no room for two more
            links and their chips at 1024 (measured 2026-11-03). Measured at 1024: the
            links take px-2 until xl (px-3 after) so the three fit on one
            line with the search still ~90px wide, no wrap and no overflow;
            with Faculty too the search would vanish, so Faculty — and a
            signed-in user's two extra links — wait for xl (Faculty for 2xl
            beside both of them). Below lg they are all in the sheet, with
            New Economy. */}
        <nav aria-label="Site" className="hidden items-center lg:flex">
          <Link href="/academy" className={barLinkClass}>
            The Academy
          </Link>
          <Link href="/programs" className={barLinkClass}>
            Programs
          </Link>
          {MARKETPLACE_OPEN && (
            <Link href="/marketplace" className={barLinkClass}>
              Marketplace
            </Link>
          )}
          {showFaculty && (
            <Link
              href="/faculty"
              className={cn(barLinkClass, "hidden", isInstructor ? "2xl:inline-flex" : "xl:inline-flex")}
            >
              Faculty
            </Link>
          )}
          {user && !gated && (
            <Link href="/dashboard" className={cn(barLinkClass, "hidden xl:inline-flex")}>
              My Learning
            </Link>
          )}
          {isInstructor && (
            <Link href="/instructor" className={cn(barLinkClass, "hidden xl:inline-flex")}>
              Instructor Dashboard
            </Link>
          )}
          {isSeller && (
            <Link href={SELLER_HOME} className={cn(barLinkClass, "hidden xl:inline-flex")}>
              Creator area
            </Link>
          )}
        </nav>

        {/* The nine dots open the WorldStreet platform switcher (ws/nav panel). */}
        <PlatformDots current="academy" className="ws-touch-target text-fg-muted" />
        <ThemeToggle className="hidden h-10 w-10 border-transparent text-fg-muted hover:bg-surface-strong hover:text-fg lg:flex" />

        {user && gated && gate?.hasOpenProof ? (
          <Link href="/dashboard/checkout/pending" className={signedInPrimary}>
            <span className="sm:hidden">Payment</span>
            <span className="hidden sm:inline">Payment status</span>
          </Link>
        ) : user && gated ? (
          // Same words as the guest CTA (owner, 2026-11-11: "change that
          // Choose button to Join WMA"); it still leads to the school picker.
          <Link href="/schools?start=1" className={signedInPrimary}>
            Join {BRAND.shortName}
          </Link>
        ) : user ? (
          // Authenticated: one gold path back into the app. The label
          // shortens below sm to keep the bar inside a 360px viewport.
          <Link href="/dashboard" className={signedInPrimary}>
            <span className="sm:hidden">Dashboard</span>
            <span className="hidden sm:inline">Go to dashboard</span>
          </Link>
        ) : (
          // Not authenticated: one button, Join WMA, to the WorldStreet sign-in
          // page (Owen, 2026-11-12: "no point of the sign in button"). It returns
          // to this page, or from the homepage to the dashboard, which the gate
          // turns into the schools for anyone who hasn't paid. The Sign in
          // button, and Join WMA's old register link, kept commented:
          // <Button
          //   variant="ghost"
          //   className="hidden h-10 rounded-full px-4 text-14 font-medium text-fg hover:bg-surface-strong lg:inline-flex dark:hover:bg-surface-strong"
          //   render={<a href={loginHref} />}
          // >
          //   Sign in
          // </Button>
          // <a href={REGISTER_URL} className={primaryClass}>
          <a href={loginHref} className={primaryClass}>
            Join {BRAND.shortName}
          </a>
        )}

        {/* Signed in: their picture at the top right, as on every platform (Owen, 7 Dec 2026). */}
        {user && (
          <Link
            href={gated ? "/schools" : "/dashboard/profile"}
            aria-label={gated ? "Choose a program" : "Your profile"}
            className="ws-touch-target flex size-10 shrink-0 items-center justify-center rounded-full outline-none transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-strong focus-visible:ring-2 focus-visible:ring-brand-solid/40"
          >
            <Avatar className="size-8 ring-1 ring-line-subtle">
              {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
              <AvatarFallback className="bg-surface-strong text-[10px] font-semibold text-fg">
                {`${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase() || "U"}
              </AvatarFallback>
            </Avatar>
          </Link>
        )}

        <MarketingMobileNav
          links={sheetLinks}
          actions={sheetActions}
          actionsNote={user ? undefined : "Uses your WorldStreet account. New to WorldStreet? You can create one there."}
          counts={counts}
          className="lg:hidden"
        />
      </div>
    </NavbarShell>
  )
}
