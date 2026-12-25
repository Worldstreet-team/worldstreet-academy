"use client"
import { Glyph, ArrowDown01Icon, BookOpen01Icon, Bookmark02Icon, Brain01Icon, Calendar03Icon, Certificate01Icon, ChampionIcon, ClipboardCheckIcon, ChartUpIcon, DashboardSquare01Icon, DollarCircleIcon, EyeIcon, GameController01Icon, HelpCircleIcon, Inbox, LinkSquare02Icon, Logout01Icon, MentoringIcon, Message01Icon, ReceiptTextIcon, Store01Icon, Task01Icon, TeachingIcon, UserGroup02Icon, UserMultiple02Icon, Video01Icon, VideoReplayIcon, Wallet01Icon } from "@/components/icons"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"


import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useUser } from "@/components/providers/user-provider"
import { LogoutConfirmDialog } from "@/components/shared/logout-confirm-dialog"
import { useUnreadCount } from "@/lib/hooks/use-unread-count"
import { useOngoingCall } from "@/components/providers/call-provider"
import { useSidebarActivity } from "@/lib/hooks/use-sidebar-activity"
import { useEnrollments, useNotificationFeed } from "@/lib/hooks/queries"
import { enrollmentHref, grantsAccess, isFileProductEnrollment, isMentorEnrollment, pickHero } from "@/lib/dashboard-home"
import { useNow } from "@/lib/hooks/use-now"
import { BRAND } from "@/lib/brand"
import { BrandLockup } from "@/components/shared/brand-lockup"
import { TOUR_OPEN_GROUP_EVENT, navTourKey } from "@/lib/dashboard-tour"
import { cn } from "@/lib/utils"

/**
 * Student rail — a cousin of the hub's rail
 * (dashboard-revamp/components/app-sidebar.tsx), not a copy: the same
 * tokens, lockup, groups and badges, on a different silhouette. Flush to the
 * edge on the `sidebar` (sunken) step with one right hairline, no inset
 * card, no glass, no crown wash. Rows are h-9 pills with a bare 18px icon;
 * the active row is a neutral fill with a gold icon — never a gold fill, no
 * edge tick. Group labels are sentence case. Sections fold with a CSS height
 * transition (Base UI Collapsible), and nothing here animates on its own.
 *
 * Ordered by how often a learner needs each destination: resume → learn →
 * talk → account → the rest of WorldStreet.
 */

type Icon = typeof DashboardSquare01Icon

type NavItem = {
  title: string
  href: string
  icon: Icon
  match?: (pathname: string) => boolean
}

/**
 * Primary loop — the reasons a learner opens the Academy at all. Order and
 * labels follow the student portal of institutional blueprint §11.
 */
const learnItems: NavItem[] = [
  { title: "Dashboard", href: "/dashboard", icon: DashboardSquare01Icon, match: (p) => p === "/dashboard" },
  // No in-dashboard "Programs" catalogue beside this (owner, 2026-09-18) — a
  // second, similar name was where learners got lost. A program's own pages
  // (player, overview, exam) sit under My programs; browsing is the public
  // /programs catalogue.
  {
    title: "My programs",
    href: "/dashboard/my-courses",
    icon: BookOpen01Icon,
    match: (p) =>
      p === "/dashboard/my-courses" ||
      (p.startsWith("/dashboard/courses/") && !p.includes("/certificate")),
  },
  {
    title: "My classes",
    href: "/dashboard/meetings",
    icon: Calendar03Icon,
    match: (p) => p.startsWith("/dashboard/meetings"),
  },
  {
    title: "Recordings",
    href: "/dashboard/recordings",
    icon: VideoReplayIcon,
    match: (p) => p.startsWith("/dashboard/recordings"),
  },
  {
    title: "Assignments",
    href: "/dashboard/assignments",
    icon: Task01Icon,
    match: (p) => p.startsWith("/dashboard/assignments"),
  },
  {
    title: "Assessments",
    href: "/dashboard/assessments",
    icon: ClipboardCheckIcon,
    match: (p) => p.startsWith("/dashboard/assessments"),
  },
  { title: "My points", href: "/dashboard/points", icon: ChampionIcon, match: (p) => p === "/dashboard/points" },
  {
    title: "Certificates",
    href: "/dashboard/certificates",
    icon: Certificate01Icon,
    match: (p) => p === "/dashboard/certificates" || p.includes("/certificate"),
  },
]

/** Executive-package mentees only (`isMentorEnrollment`). */
const mentorshipItem: NavItem = {
  title: "Mentorship",
  href: "/dashboard/mentorship",
  icon: MentoringIcon,
  match: (p) => p.startsWith("/dashboard/mentorship"),
}

/** Instructors and admins only. */
const teachItem: NavItem = {
  title: "Teach",
  href: "/instructor",
  icon: TeachingIcon,
  match: (p) => p.startsWith("/instructor"),
}

/** Faculty admins only (`isFacultyAdmin`): the programs a super admin gave them to oversee. */
const facultyItem: NavItem = {
  title: "My faculty",
  href: "/dashboard/faculty",
  icon: TeachingIcon,
  match: (p) => p.startsWith("/dashboard/faculty"),
}

/** Live/social — carries unread and in-progress state. */
const connectItems: NavItem[] = [
  {
    title: "Inbox",
    href: "/dashboard/notifications",
    icon: Inbox,
    match: (p) => p === "/dashboard/notifications",
  },
  {
    title: "Messages",
    href: "/dashboard/messages",
    icon: Message01Icon,
    match: (p) => p === "/dashboard/messages",
  },
  {
    title: "Communities",
    href: "/dashboard/communities",
    icon: UserMultiple02Icon,
    match: (p) => p === "/dashboard/communities",
  },
]

/** Low-frequency destinations. Reachable, but not competing for attention. */
const accountItems: NavItem[] = [
  { title: "Wallet", href: "/dashboard/wallet", icon: Wallet01Icon, match: (p) => p.startsWith("/dashboard/wallet") },
  { title: "Payments", href: "/dashboard/payments", icon: ReceiptTextIcon, match: (p) => p === "/dashboard/payments" },
  // WMA Partners is paused for learners until the new referral structure is set (Kenny, 2026-12-17).
  // To bring it back, restore this entry and the redirect in app/(platform)/dashboard/referrals/page.tsx.
  {
    title: "Bookmarks",
    href: "/dashboard/bookmarks",
    icon: Bookmark02Icon,
    match: (p) => p === "/dashboard/bookmarks",
  },
  {
    title: "Help",
    href: "/dashboard/help",
    icon: HelpCircleIcon,
    match: (p) => p === "/dashboard/help",
  },
]

/**
 * A learner who hasn't paid for a program yet (the school-first gate) reaches
 * only the gate's exempt pages, so the rail lists just those (live QA,
 * 2026-11-12): the rest would only send them back to the schools.
 */
const gatedItems: NavItem[] = [
  { title: "Choose a program", href: "/schools", icon: BookOpen01Icon, match: (p) => p.startsWith("/schools") },
  {
    title: "Apply to teach",
    href: "/dashboard/become-instructor",
    icon: TeachingIcon,
    match: (p) => p.startsWith("/dashboard/become-instructor"),
  },
  { title: "Payments", href: "/dashboard/payments", icon: ReceiptTextIcon, match: (p) => p === "/dashboard/payments" },
]

type WorldStreetApp = { title: string; description: string; href: string; icon: Icon }

/**
 * Every WorldStreet app except this one. Source: the hub's NAV_GROUPS
 * "Worldstreet" group (dashboard-revamp/components/app-sidebar.tsx) — same
 * hosts, descriptions and icons ("Store" is "Shop" here, the DS cross-app
 * label) — plus the hub itself, which the hub doesn't list. The hub is
 * www.worldstreetgold.com: its README and root layout say so, and
 * dashboard.worldstreetgold.com only redirects to www's login. Vivid AI is a
 * route on the hub, so it is absolute here.
 */
const WORLDSTREET_APPS: readonly WorldStreetApp[] = [
  { title: "Dashboard", description: "Wallet, portfolio and trading", href: "https://www.worldstreetgold.com", icon: DashboardSquare01Icon },
  { title: "Shop", description: "Official merchandise", href: "https://shop.worldstreetgold.com", icon: Store01Icon },
  { title: "Social", description: "Community hub", href: "https://social.worldstreetgold.com", icon: UserGroup02Icon },
  { title: "Xstream", description: "Live streaming", href: "https://xtreme.worldstreetgold.com", icon: Video01Icon },
  { title: "Forex Trading", description: "Currency pairs", href: "https://portal.worldstreetgold.com", icon: DollarCircleIcon },
  { title: "Vivid AI", description: "AI-powered insights", href: "https://www.worldstreetgold.com/vivid", icon: Brain01Icon },
  { title: "Vision", description: "Vision broadcast", href: "https://vision.worldstreetgold.com", icon: EyeIcon },
  { title: "Arcade", description: "Games", href: "https://arcade.worldstreetgold.com", icon: GameController01Icon },
  { title: "Prediction", description: "Prediction markets", href: "https://prediction.worldstreetgold.com", icon: ChartUpIcon },
]

function isActive(item: NavItem, pathname: string) {
  return item.match ? item.match(pathname) : pathname === item.href
}

/**
 * The rail surface: flush to the viewport edge on the sunken step, one
 * hairline on its right — the primitive's own `sidebar` variant. The hub
 * floats its rail as an inset card with 22px corners, a ring, a shadow and
 * a gold crown wash; the Academy deliberately does not (owner, 2026-09-16:
 * similar to the hub, not the same). Same tokens, same lockup, a different
 * silhouette.
 */
const RAIL = "[&_[data-slot=sidebar-inner]]:relative"

/** One height, one shape, one icon size for every row: a pill, not the hub's rounded square. */
const ROW = "h-9 gap-3 rounded-full px-3 text-[13.5px] [&_svg]:size-[18px] focus-visible:ring-inset"

/**
 * Icon mode: the primitive pins buttons to a 32px square with 8px padding.
 * The hub's collapsed row is full-width with the glyph centred instead.
 */
const COLLAPSED_ROW = "group-data-[collapsible=icon]:size-full! group-data-[collapsible=icon]:justify-center"

const TRIGGER =
  "size-9 shrink-0 rounded-full text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground [&_svg]:size-[18px]!"

/** `label` is the visual pill; `spoken` is the state a screen reader hears after the row's name. */
type Badge = { label: string; spoken: string; tone: "neutral" | "brand" | "live" }

/** Count/state pill on the right of a row — the hub's badge. Visual only: the row's name carries `spoken`. */
function NavBadge({ badge }: { badge: Badge }) {
  return (
    <span
      aria-hidden
      className={cn(
        "ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-[10px] font-bold leading-none tabular-nums",
        badge.tone === "brand" ? "bg-primary/[0.14] text-ws-gold" : "bg-foreground/[0.08] text-muted-foreground",
      )}
    >
      {badge.tone === "live" && <span aria-hidden className="size-1.5 rounded-full bg-credit" />}
      {badge.label}
    </span>
  )
}

function NavRow({
  item,
  active,
  collapsed,
  badge,
}: {
  item: NavItem
  active: boolean
  collapsed: boolean
  badge?: Badge
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<Link href={item.href} />}
        isActive={active}
        tooltip={item.title}
        data-tour={navTourKey(item.href)}
        className={cn(
          ROW,
          COLLAPSED_ROW,
          "group-data-[collapsible=icon]:p-2!",
          "relative text-foreground/75 transition-colors duration-[var(--ws-motion-fast)]",
          "hover:bg-foreground/[0.04] hover:text-foreground active:bg-foreground/[0.06] active:text-foreground",
          "data-active:bg-foreground/[0.07] data-active:font-medium data-active:text-foreground",
        )}
      >
        {/* No chip, no edge tick: the row is a pill, and the icon alone goes
            gold to say "you are here" — the only gold on the rail besides badges. */}
        <span className="relative flex size-[18px] shrink-0 items-center justify-center">
          <Glyph
            icon={item.icon}
            className={cn(
              "transition-colors duration-[var(--ws-motion-fast)]",
              active ? "text-primary" : "text-muted-foreground",
            )}
          />
          {/* Icon mode has no room for the pill; state that needs attention
              (unread, live) keeps a dot on the chip. */}
          {collapsed && badge && badge.tone !== "neutral" && (
            <span
              aria-hidden
              className={cn(
                "absolute -right-0.5 -top-0.5 size-2 rounded-full ring-2 ring-sidebar",
                badge.tone === "brand" ? "bg-primary" : "bg-credit",
              )}
            />
          )}
        </span>
        <span className={cn("flex-1 truncate", collapsed && "sr-only")}>
          {item.title}
          {/* The pill and icon mode's dot are visual; the name says the state
              in both modes ("Messages, 3 unread"). */}
          {badge && <span className="sr-only">, {badge.spoken}</span>}
        </span>
        {badge && !collapsed && <NavBadge badge={badge} />}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/** The products rail is a footnote: bare icon, dimmer rows, external glyph. */
function AppRow({ app, collapsed, isMobile }: { app: WorldStreetApp; collapsed: boolean; isMobile: boolean }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<a href={app.href} target="_blank" rel="noopener noreferrer" />}
        // Unlike the Academy rows, these explain themselves in the open rail
        // too: the names alone don't say what Vision or Xstream are.
        tooltip={{
          children: collapsed ? `${app.title} · ${app.description}` : app.description,
          hidden: isMobile,
        }}
        className={cn(
          ROW,
          COLLAPSED_ROW,
          "group-data-[collapsible=icon]:p-[9px]!",
          "text-muted-foreground transition-colors duration-[var(--ws-motion-fast)]",
          "hover:bg-foreground/[0.04] hover:text-foreground active:bg-foreground/[0.06] active:text-foreground",
        )}
      >
        <Glyph icon={app.icon} className="text-muted-foreground/80" />
        <span className={cn("flex-1 truncate", collapsed && "sr-only")}>{app.title}</span>
        {!collapsed && (
          <Glyph icon={LinkSquare02Icon} aria-hidden className="size-3! shrink-0 text-muted-foreground/40" />
        )}
        <span className="sr-only">(opens in a new tab)</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/**
 * A rail section: the hub's SectionLabel eyebrow over rows that fold away.
 * Only Learn starts open (owner call, 2026-09-16): it is the reason a learner
 * is here, and with every group open the rail was a wall of rows. Connect,
 * Account and WorldStreet start folded; a folded group still opens itself
 * the moment one of its rows is the current page.
 */
function NavGroup({
  id,
  label,
  hasActive,
  collapsed,
  defaultOpen = false,
  children,
}: {
  /** Named groups can be opened by the dashboard tour (`TOUR_OPEN_GROUP_EVENT`). */
  id?: string
  label: string
  hasActive: boolean
  collapsed: boolean
  /** Start expanded. Every group also opens when it holds the active row. */
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(defaultOpen || hasActive)

  // The tour spotlights rows inside folded groups (Wallet, Help): it asks for
  // the group by id and the group unfolds before the row is measured.
  React.useEffect(() => {
    if (!id) return
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setOpen(true)
    }
    window.addEventListener(TOUR_OPEN_GROUP_EVENT, onOpen)
    return () => window.removeEventListener(TOUR_OPEN_GROUP_EVENT, onOpen)
  }, [id])

  // A folded section must not hide where you are: it re-opens when one of its
  // rows becomes active. Adjusted during render, so it lands in the same paint.
  const [prevActive, setPrevActive] = React.useState(hasActive)
  if (prevActive !== hasActive) {
    setPrevActive(hasActive)
    if (hasActive) setOpen(true)
  }

  if (collapsed) {
    return (
      <SidebarGroup className="border-t border-sidebar-border px-0 py-1.5 first:border-t-0">
        <SidebarMenu className="gap-0.5">{children}</SidebarMenu>
      </SidebarGroup>
    )
  }

  return (
    <SidebarGroup className="px-0 py-2">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          className={cn(
            // Sentence case at 12px, not the hub's tracked 10px capitals.
            "flex w-full items-center gap-2 rounded-full px-3 pb-1.5 pt-0.5 text-[12px] font-semibold outline-none transition-colors duration-[var(--ws-motion-fast)] focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            hasActive ? "text-foreground" : "text-muted-foreground/80 hover:text-foreground",
          )}
        >
          <span className="flex-1 text-left">{label}</span>
          <Glyph
            icon={ArrowDown01Icon}
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground/50 transition-transform duration-[var(--ws-motion-base)] motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-[var(--ws-motion-base)] ease-(--ws-ease) data-starting-style:h-0 data-ending-style:h-0 motion-reduce:transition-none">
          <SidebarMenu className="gap-0.5">{children}</SidebarMenu>
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  )
}

/** `gated`: the learner hasn't paid for a program yet, so the rail shows only the pages open to them. */
export function AppSidebar({ gated = false }: { gated?: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const user = useUser()
  const { state, isMobile } = useSidebar()
  // The mobile sheet always shows the full rail, whatever the desktop cookie says.
  const collapsed = state === "collapsed" && !isMobile
  const unreadCount = useUnreadCount()
  const hasOngoingCall = useOngoingCall()
  const { activeMeetings, invites } = useSidebarActivity()
  const { data: enrollments = [] } = useEnrollments()

  const userInitials =
    `${user.firstName?.[0] || ""}${user.lastName?.[0] || ""}`.toUpperCase() || "U"
  const isInstructor = user.role === "INSTRUCTOR" || user.role === "ADMIN"

  const now = useNow()

  /**
   * Resuming a course is the single most common reason a learner returns. The
   * card offers the home hero's program — the same selector (`pickHero`), so
   * the rail and the hero never point at different programs — but only when
   * that program opens the player. A reserved seat (or any other state the
   * hero explains) is not something to "continue", so the card stays away.
   */
  const resume = React.useMemo(() => {
    const hero = pickHero(enrollments, now)
    return hero && grantsAccess(hero.enrollment) ? hero.enrollment : null
  }, [enrollments, now])

  // Only enrollments that still open the player count as "in progress".
  const inProgressCount = enrollments.filter((e) => grantsAccess(e) && !isFileProductEnrollment(e) && e.progress < 100).length
  // Scheduled classes are in the list too: only count what is live now.
  const liveCount = activeMeetings.filter((m) => m.status === "active").length + invites.length
  const hasMentorship = enrollments.some(isMentorEnrollment)
  const inboxUnread = useNotificationFeed().data?.unreadCount ?? 0

  // The meetings page is titled "Meetings" for people who can host (see the page); learners see "My classes".
  const learn = [
    ...learnItems.map((i) => (isInstructor && i.href === "/dashboard/meetings" ? { ...i, title: "Meetings" } : i)),
    ...(hasMentorship ? [mentorshipItem] : []),
    ...(isInstructor ? [teachItem] : []),
    ...(user.isFacultyAdmin ? [facultyItem] : []),
  ]

  React.useEffect(() => {
    // Gated pages would only redirect to the schools; nothing worth warming.
    if (gated) return
    const routes = [
      ...learnItems.map((i) => i.href),
      ...(hasMentorship ? [mentorshipItem.href] : []),
      ...connectItems.map((i) => i.href),
      ...accountItems.map((i) => i.href),
      isInstructor ? teachItem.href : "/dashboard/become-instructor",
    ]
    routes.forEach((r) => router.prefetch(r))
  }, [router, isInstructor, hasMentorship, gated])

  const badgeFor = (item: NavItem): Badge | undefined => {
    if (item.href === "/dashboard/my-courses" && inProgressCount > 0) {
      return { label: String(inProgressCount), spoken: `${inProgressCount} in progress`, tone: "neutral" }
    }
    if (item.href === "/dashboard/messages") {
      if (hasOngoingCall) return { label: "On call", spoken: "on a call", tone: "live" }
      if (unreadCount > 0) {
        return { label: unreadCount > 99 ? "99+" : String(unreadCount), spoken: `${unreadCount} unread`, tone: "brand" }
      }
    }
    if (item.href === "/dashboard/notifications" && inboxUnread > 0) {
      return { label: inboxUnread > 99 ? "99+" : String(inboxUnread), spoken: `${inboxUnread} unread`, tone: "brand" }
    }
    if (item.href === "/dashboard/meetings" && liveCount > 0) {
      return { label: `${liveCount} live`, spoken: `${liveCount} live`, tone: "live" }
    }
    return undefined
  }

  const rows = (items: NavItem[]) =>
    items.map((item) => (
      <NavRow
        key={item.href}
        item={item}
        active={isActive(item, pathname)}
        collapsed={collapsed}
        badge={badgeFor(item)}
      />
    ))

  return (
    <Sidebar variant="sidebar" collapsible="icon" className={RAIL}>
      {/* Lockup + rail toggle. Collapsed: the mark, and the toggle under it.
          The logo opens the public landing — the shell already lives at
          /dashboard. */}
      <SidebarHeader className="gap-0 px-3 pb-2 pt-5">
        <div className={cn("flex items-center gap-2", collapsed && "justify-center")}>
          <Link
            href="/"
            aria-label={`${BRAND.name} home`}
            className={cn(
              "flex min-w-0 flex-1 items-center rounded-[10px] outline-none transition-opacity duration-[var(--ws-motion-fast)] hover:opacity-85 focus-visible:ring-2 focus-visible:ring-sidebar-ring",
              collapsed && "flex-none",
            )}
          >
            {collapsed ? (
              <Image
                src="/brand/wsa-mark.png"
                alt=""
                width={26}
                height={26}
                className="h-[26px] w-[26px] shrink-0 object-contain"
              />
            ) : (
              <BrandLockup truncate />
            )}
          </Link>
          {!collapsed && <SidebarTrigger className={TRIGGER} />}
        </div>
        {collapsed && <SidebarTrigger className={cn(TRIGGER, "mx-auto mt-2")} />}
      </SidebarHeader>

      <SidebarContent className="gap-0 px-3 pb-3 pt-1 group-data-[collapsible=icon]:overflow-y-auto">
        {/* Continue learning — the primary job, one click from anywhere. */}
        {resume && !collapsed && (
          <Link
            href={enrollmentHref(resume)}
            className="mb-1 mt-1 block rounded-[20px] border border-border bg-card p-3.5 outline-none transition-colors duration-[var(--ws-motion-fast)] hover:bg-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring dark:border-transparent"
          >
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Continue learning
            </p>
            <p className="mt-1.5 line-clamp-2 text-[13.5px] font-semibold leading-snug text-foreground">
              {resume.courseTitle}
            </p>
            <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-surface-sunken">
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${Math.max(resume.progress, 2)}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] tabular-nums text-muted-foreground">
              {resume.progress}% complete
            </p>
          </Link>
        )}

        {gated ? (
          // Not paid yet: only the pages open to them (live QA, 2026-11-12).
          <NavGroup label="Get started" hasActive={gatedItems.some((i) => isActive(i, pathname))} collapsed={collapsed} defaultOpen>
            {rows(gatedItems)}
          </NavGroup>
        ) : (
          <>
            <NavGroup
              label="Learn"
              hasActive={learn.some((i) => isActive(i, pathname))}
              collapsed={collapsed}
              defaultOpen
            >
              {rows(learn)}
            </NavGroup>

            <NavGroup label="Connect" hasActive={connectItems.some((i) => isActive(i, pathname))} collapsed={collapsed}>
              {rows(connectItems)}
            </NavGroup>

            <NavGroup id="account" label="Account" hasActive={accountItems.some((i) => isActive(i, pathname))} collapsed={collapsed}>
              {rows(accountItems)}
            </NavGroup>
          </>
        )}

        {/* No "Become an instructor" card here: staff tutors are hired a few
            at a time through /careers, not recruited from every student's
            sidebar (owner, 2026-11-05). */}

        {/* The rest of the ecosystem — every app, each in a new tab. */}
        <NavGroup label="WorldStreet" hasActive={false} collapsed={collapsed}>
          {WORLDSTREET_APPS.map((app) => (
            <AppRow key={app.title} app={app} collapsed={collapsed} isMobile={isMobile} />
          ))}
        </NavGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border px-3 py-2.5">
        <div className={cn("flex items-center gap-1", collapsed && "justify-center")}>
          <Link
            // The profile page is behind the gate; until they've paid, the card leads to the schools.
            href={gated ? "/schools" : "/dashboard/profile"}
            aria-label={collapsed ? (gated ? "Choose a program" : "Profile") : undefined}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] p-1.5 outline-none transition-colors duration-[var(--ws-motion-fast)] hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring",
              collapsed && "flex-none",
            )}
          >
            <Avatar className="size-8 shrink-0 ring-1 ring-border">
              {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
              <AvatarFallback className="bg-accent text-[11px] font-semibold text-foreground">
                {userInitials}
              </AvatarFallback>
            </Avatar>
            {!collapsed && (
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-[13px] font-medium text-foreground">
                  {user.firstName} {user.lastName}
                </span>
                <span className="truncate text-[11px] text-muted-foreground">{user.email}</span>
              </span>
            )}
          </Link>
          {!collapsed && (
            <LogoutConfirmDialog>
              {(openLogout) => (
                <button
                  type="button"
                  onClick={openLogout}
                  aria-label="Log out"
                  className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-[var(--ws-motion-fast)] hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <Glyph icon={Logout01Icon} className="size-[18px]" />
                </button>
              )}
            </LogoutConfirmDialog>
          )}
        </div>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  )
}
