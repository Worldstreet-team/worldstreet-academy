"use client"
import { Glyph, ArrowDown01Icon, BookOpen01Icon, Bookmark02Icon, Calendar03Icon, Certificate01Icon, ChampionIcon, ClipboardCheckIcon, Compass01Icon, GiftIcon, HelpCircleIcon, HouseIcon, Inbox, Logout01Icon, MentoringIcon, Message01Icon, Mortarboard01Icon, ReceiptTextIcon, Task01Icon, TeachingIcon, UserMultiple02Icon, VideoReplayIcon, Wallet01Icon } from "@/components/icons"

import * as React from "react"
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
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useUser } from "@/components/providers/user-provider"
import { LogoutConfirmDialog } from "@/components/shared/logout-confirm-dialog"
import { PlatformSwitcher } from "@/components/platform/platform-switcher"
import { useUnreadCount } from "@/lib/hooks/use-unread-count"
import { useOngoingCall } from "@/components/providers/call-provider"
import { useSidebarActivity } from "@/lib/hooks/use-sidebar-activity"
import { useEnrollments, useNotificationFeed } from "@/lib/hooks/queries"
import { grantsAccess, isFileProductEnrollment, isMentorEnrollment } from "@/lib/dashboard-home"
import { SCHOOLS } from "@/lib/schools"
import { TOUR_OPEN_GROUP_EVENT, navTourKey } from "@/lib/dashboard-tour"
import { cn } from "@/lib/utils"

/**
 * Student rail (Owen's light redesign, 2026-12-01): on the page background sit
 * a platform pill ("Tap to switch platforms") and one white card holding the
 * title and collapse button, the green "Join Live Cohort" card, the six
 * everyday rows and two quiet folded groups, and the user. The active row is
 * raised (white, soft shadow, green icon); the rest are plain with muted icons.
 */

type Icon = typeof HouseIcon

export type NavItem = {
  title: string
  href: string
  icon: Icon
  match?: (pathname: string) => boolean
}

/** The everyday loop, always visible. Real routes and the pages' own names. */
export const primaryItems: NavItem[] = [
  { title: "Home", href: "/dashboard", icon: HouseIcon, match: (p) => p === "/dashboard" },
  { title: "All Schools", href: "/schools", icon: Compass01Icon, match: (p) => p.startsWith("/schools") },
  // "My programs", not the mockup's "My Courses": no second, similar name
  // beside it (owner, 2026-09-18) — that was where learners got lost.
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
    title: "Assignments",
    href: "/dashboard/assignments",
    icon: Task01Icon,
    match: (p) => p.startsWith("/dashboard/assignments"),
  },
  {
    title: "Certificates",
    href: "/dashboard/certificates",
    icon: Certificate01Icon,
    match: (p) => p === "/dashboard/certificates" || p.includes("/certificate"),
  },
]

/** Less frequent learning pages, folded under "More". */
const moreItems: NavItem[] = [
  {
    title: "Recordings",
    href: "/dashboard/recordings",
    icon: VideoReplayIcon,
    match: (p) => p.startsWith("/dashboard/recordings"),
  },
  {
    title: "Assessments",
    href: "/dashboard/assessments",
    icon: ClipboardCheckIcon,
    match: (p) => p.startsWith("/dashboard/assessments"),
  },
  { title: "My points", href: "/dashboard/points", icon: ChampionIcon, match: (p) => p === "/dashboard/points" },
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
  {
    title: "WMA Partners",
    href: "/dashboard/referrals",
    icon: GiftIcon,
    match: (p) => p.startsWith("/dashboard/referrals"),
  },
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
  {
    title: "WMA Partners",
    href: "/dashboard/referrals",
    icon: GiftIcon,
    match: (p) => p.startsWith("/dashboard/referrals"),
  },
]

export function isActive(item: NavItem, pathname: string) {
  return item.match ? item.match(pathname) : pathname === item.href
}

/**
 * The primitive's floating rail, minus its own surface: the pill and the card
 * draw their own, so the page background shows between them as in the mockup.
 */
const RAIL =
  "[&_[data-slot=sidebar-inner]]:bg-transparent! [&_[data-slot=sidebar-inner]]:shadow-none! [&_[data-slot=sidebar-inner]]:ring-0!"

/** One height, one shape, one icon size for every row: a 40px pill. */
const ROW = "h-10 gap-3 rounded-full px-3 text-[14px] [&_svg]:size-[18px] focus-visible:ring-inset"

/** Icon mode: a centred 40px circle instead of the primitive's 32px square. */
const COLLAPSED_ROW =
  "group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:justify-center"

const TRIGGER =
  "ws-icon-mono size-9 shrink-0 rounded-[10px] text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground [&_svg]:size-[18px]!"

/** `label` is the visual pill; `spoken` is the state a screen reader hears after the row's name. */
type Badge = { label: string; spoken: string; tone: "neutral" | "brand" | "live" }

/** Count/state pill on the right of a row — the hub's badge. Visual only: the row's name carries `spoken`. */
function NavBadge({ badge }: { badge: Badge }) {
  return (
    <span
      aria-hidden
      className={cn(
        "ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-[10px] font-bold leading-none tabular-nums",
        badge.tone === "brand" ? "bg-primary/[0.12] text-ws-gold" : "bg-foreground/[0.06] text-muted-foreground",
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
  onNavigate,
}: {
  item: NavItem
  active: boolean
  collapsed: boolean
  badge?: Badge
  onNavigate?: () => void
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<Link href={item.href} onClick={onNavigate} />}
        isActive={active}
        tooltip={item.title}
        data-tour={navTourKey(item.href)}
        className={cn(
          ROW,
          COLLAPSED_ROW,
          "relative text-foreground/70 transition-[background-color,color,box-shadow] duration-[var(--ws-motion-fast)]",
          "hover:bg-foreground/[0.04] hover:text-foreground active:bg-foreground/[0.06] active:text-foreground",
          // Raised, not filled: the page's white on a soft shadow, the icon going green.
          "data-active:bg-card data-active:font-semibold data-active:text-foreground data-active:shadow-sm data-active:ring-1 data-active:ring-border/80 data-active:hover:bg-card",
        )}
      >
        <span className="relative flex size-[18px] shrink-0 items-center justify-center">
          <Glyph
            icon={item.icon}
            tone={active ? "gradient" : "current"}
            className={cn("transition-colors duration-[var(--ws-motion-fast)]", !active && "text-muted-foreground")}
          />
          {/* Icon mode has no room for the pill; state that needs attention
              (unread, live) keeps a dot on the icon. */}
          {collapsed && badge && badge.tone !== "neutral" && (
            <span
              aria-hidden
              className={cn(
                "absolute -right-1 -top-1 size-2 rounded-full ring-2 ring-card",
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

/**
 * A quiet folded section under the everyday rows. Both start folded (owner
 * call, 2026-09-16: every group open was a wall of rows); a folded group
 * still opens itself the moment one of its rows is the current page.
 */
function NavGroup({
  id,
  label,
  hasActive,
  collapsed,
  attention = false,
  defaultOpen = false,
  children,
}: {
  /** Named groups can be opened by the dashboard tour (`TOUR_OPEN_GROUP_EVENT`). */
  id?: string
  label?: string
  hasActive: boolean
  collapsed: boolean
  /** A row inside is unread or live: a folded header shows a dot so it isn't missed. */
  attention?: boolean
  /** Start expanded. Every group also opens when it holds the active row. */
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpenState] = React.useState(defaultOpen || hasActive)
  // The rail stays how you left it (Owen, 2026-12-01: "a stable side menu"):
  // the open groups go in a cookie the layout reads back, so a reload doesn't refold them.
  const setOpen = React.useCallback(
    (next: boolean) => {
      setOpenState(next)
      if (!id) return
      const saved = new Set(document.cookie.match(/(?:^|; )wsa_nav_open=([^;]*)/)?.[1].split(".").filter(Boolean))
      if (next) saved.add(id)
      else saved.delete(id)
      document.cookie = `wsa_nav_open=${[...saved].join(".")}; path=/; max-age=31536000; samesite=lax`
    },
    [id],
  )

  // The tour spotlights rows inside folded groups (Wallet, Help): it asks for
  // the group by id and the group unfolds before the row is measured.
  React.useEffect(() => {
    if (!id) return
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) setOpenState(true)
    }
    window.addEventListener(TOUR_OPEN_GROUP_EVENT, onOpen)
    return () => window.removeEventListener(TOUR_OPEN_GROUP_EVENT, onOpen)
  }, [id])

  // A folded section must not hide where you are: it re-opens when one of its
  // rows becomes active. Adjusted during render, so it lands in the same paint.
  const [prevActive, setPrevActive] = React.useState(hasActive)
  if (prevActive !== hasActive) {
    setPrevActive(hasActive)
    if (hasActive) setOpenState(true)
  }

  if (collapsed) {
    return (
      <SidebarGroup className="border-t border-sidebar-border px-0 py-2 first:border-t-0">
        <SidebarMenu className="gap-1">{children}</SidebarMenu>
      </SidebarGroup>
    )
  }

  return (
    <SidebarGroup className="px-0 py-1">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger
          className={cn(
            "flex h-8 w-full items-center gap-2 rounded-full px-3 text-[12px] font-semibold outline-none transition-colors duration-[var(--ws-motion-fast)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring",
            hasActive ? "text-foreground" : "text-muted-foreground/80 hover:text-foreground",
          )}
        >
          <span className="text-left">{label}</span>
          {attention && !open && (
            <>
              <span aria-hidden className="size-1.5 rounded-full bg-primary" />
              <span className="sr-only">, new activity</span>
            </>
          )}
          <Glyph
            icon={ArrowDown01Icon}
            aria-hidden
            tone="current"
            className={cn(
              "ml-auto size-3.5 shrink-0 text-muted-foreground/60 transition-transform duration-[var(--ws-motion-base)] motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-[var(--ws-motion-base)] ease-(--ws-ease) data-starting-style:h-0 data-ending-style:h-0 motion-reduce:transition-none">
          <SidebarMenu className="gap-0.5 pt-0.5">{children}</SidebarMenu>
        </CollapsibleContent>
      </Collapsible>
    </SidebarGroup>
  )
}

/**
 * `gated`: the learner hasn't paid for a program yet, so the rail shows only the pages open to them.
 * `openGroups`: the folded groups left open last time (the `wsa_nav_open` cookie).
 */
export function AppSidebar({ gated = false, openGroups = [] }: { gated?: boolean; openGroups?: string[] }) {
  const pathname = usePathname()
  const router = useRouter()
  const user = useUser()
  const { state, isMobile, setOpenMobile } = useSidebar()
  // The mobile sheet always shows the full rail, whatever the desktop cookie says.
  const collapsed = state === "collapsed" && !isMobile
  // The phone drawer stays mounted across pages, so a tapped link closes it.
  const closeDrawer = isMobile ? () => setOpenMobile(false) : undefined
  const unreadCount = useUnreadCount()
  const hasOngoingCall = useOngoingCall()
  const { activeMeetings, invites } = useSidebarActivity()
  const { data: enrollments = [] } = useEnrollments()

  const userInitials =
    `${user.firstName?.[0] || ""}${user.lastName?.[0] || ""}`.toUpperCase() || "U"
  const isInstructor = user.role === "INSTRUCTOR" || user.role === "ADMIN"

  // No "Continue learning" card here any more (Owen, 2026-12-01): the
  // dashboard home's hero already resumes, and the rail had too much competing.

  // Only enrollments that still open the player count as "in progress".
  const inProgressCount = enrollments.filter((e) => grantsAccess(e) && !isFileProductEnrollment(e) && e.progress < 100).length
  const liveCount = activeMeetings.length + invites.length
  const hasMentorship = enrollments.some(isMentorEnrollment)
  const inboxUnread = useNotificationFeed().data?.unreadCount ?? 0

  // The meetings page is titled "Meetings" for people who can host (see the page); learners see "My classes".
  const primary = primaryItems.map((i) =>
    isInstructor && i.href === "/dashboard/meetings" ? { ...i, title: "Meetings" } : i,
  )
  const more = [
    ...moreItems,
    ...(hasMentorship ? [mentorshipItem] : []),
    ...(isInstructor ? [teachItem] : []),
    ...connectItems,
  ]

  React.useEffect(() => {
    // Gated pages would only redirect to the schools; nothing worth warming.
    if (gated) return
    const routes = [
      ...primaryItems.map((i) => i.href),
      ...moreItems.map((i) => i.href),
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
        onNavigate={closeDrawer}
      />
    ))

  const needsAttention = (items: NavItem[]) => items.some((i) => (badgeFor(i)?.tone ?? "neutral") !== "neutral")

  return (
    <Sidebar variant="floating" collapsible="icon" className={RAIL}>
      {/* The phone drawer has no floating inset of its own, so it gets the page colour and padding here. */}
      <div className={cn("flex min-h-0 flex-1 flex-col gap-2", isMobile && "bg-background p-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-[max(env(safe-area-inset-top),0.75rem)]")}>
        <SidebarHeader className="p-0">
          <PlatformSwitcher collapsed={collapsed} />
        </SidebarHeader>

        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col bg-card shadow-sm ring-1 ring-border/70",
            collapsed ? "rounded-[20px]" : "rounded-[24px]",
          )}
        >
          <div className={cn("flex items-center gap-2 pb-2 pl-5 pr-3 pt-4", collapsed && "justify-center px-0")}>
            {!collapsed && (
              <span className="flex-1 truncate text-[18px] font-semibold tracking-[-0.01em] text-foreground">Academy</span>
            )}
            <SidebarTrigger className={TRIGGER} />
          </div>

          {/* The primary card: the real enrol path starts at the schools
              (school → program → package → checkout; a payer joins the next cohort). */}
          <SidebarMenu className={cn("px-3 pb-3 pt-1", collapsed && "px-0")}>
            <SidebarMenuItem>
              <SidebarMenuButton
                render={<Link href="/schools" onClick={closeDrawer} />}
                tooltip="Join Live Cohort"
                className={cn(
                  "h-auto gap-3 rounded-[16px] bg-(image:--ac-cta-gradient) px-3 py-3 text-primary-foreground shadow-cta outline-none transition-[filter] duration-[var(--ws-motion-fast)]",
                  "hover:text-primary-foreground hover:brightness-110 active:text-primary-foreground active:brightness-95 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
                  "group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-[14px]",
                )}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary-foreground/15">
                  <Glyph icon={Mortarboard01Icon} className="size-5! text-primary-foreground" />
                </span>
                <span className={cn("grid min-w-0 leading-tight", collapsed && "sr-only")}>
                  <span className="truncate text-[14px] font-semibold">Join Live Cohort</span>
                  <span className="truncate text-[11.5px] text-primary-foreground/80">{SCHOOLS.length} Schools, One Path</span>
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>

          <SidebarContent className={cn("gap-0 px-3 pb-3 group-data-[collapsible=icon]:overflow-y-auto", collapsed && "px-0")}>
            {gated ? (
              // Not paid yet: only the pages open to them (live QA, 2026-11-12).
              <SidebarMenu className="gap-1">{rows(gatedItems)}</SidebarMenu>
            ) : (
              <>
                <SidebarMenu className="gap-1">{rows(primary)}</SidebarMenu>

                <div className={cn("mt-3 flex flex-col", collapsed && "mt-2 border-t border-sidebar-border pt-2")}>
                  <NavGroup
                    id="more"
                    label="More"
                    defaultOpen={openGroups.includes("more")}
                    hasActive={more.some((i) => isActive(i, pathname))}
                    attention={needsAttention(more)}
                    collapsed={collapsed}
                  >
                    {rows(more)}
                  </NavGroup>

                  <NavGroup
                    id="account"
                    label="Account"
                    defaultOpen={openGroups.includes("account")}
                    hasActive={accountItems.some((i) => isActive(i, pathname))}
                    collapsed={collapsed}
                  >
                    {rows(accountItems)}
                  </NavGroup>
                </div>
              </>
            )}

            {/* No "Become an instructor" card here: staff tutors are hired a few
                at a time through /careers, not recruited from every student's
                sidebar (owner, 2026-11-05). */}

            {/* No "WorldStreet" apps group any more (Owen, 2026-12-01): the
                platform switcher in the top pill lists every platform. */}
          </SidebarContent>

          <SidebarFooter className={cn("p-3 pt-0", collapsed && "px-0 pb-3")}>
            <div
              className={cn(
                "flex items-center gap-1 rounded-[16px]",
                collapsed ? "justify-center" : "bg-background p-1.5 ring-1 ring-border/60",
              )}
            >
              <Link
                // The profile page is behind the gate; until they've paid, the card leads to the schools.
                href={gated ? "/schools" : "/dashboard/profile"}
                onClick={closeDrawer}
                aria-label={collapsed ? (gated ? "Choose a program" : "Profile") : undefined}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2.5 rounded-[12px] p-1 outline-none transition-colors duration-[var(--ws-motion-fast)] hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring",
                  collapsed && "flex-none rounded-full",
                )}
              >
                <Avatar className="size-8 shrink-0 ring-1 ring-border">
                  {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
                  <AvatarFallback className="bg-(--ac-green-50) text-[11px] font-semibold text-(--ac-green-800)">
                    {userInitials}
                  </AvatarFallback>
                </Avatar>
                {!collapsed && (
                  <span className="grid min-w-0 flex-1 text-left leading-tight">
                    <span className="truncate text-[13px] font-semibold text-foreground">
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
                      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive outline-none transition-colors duration-[var(--ws-motion-fast)] hover:bg-destructive/15 focus-visible:ring-2 focus-visible:ring-destructive/40"
                    >
                      <Glyph icon={Logout01Icon} className="size-4 text-destructive" />
                    </button>
                  )}
                </LogoutConfirmDialog>
              )}
            </div>
          </SidebarFooter>
        </div>
      </div>
    </Sidebar>
  )
}
