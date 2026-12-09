"use client"
import { BookOpen, CalendarDays, ChartLine, ChartUpIcon, ChevronDown, ClipboardCheck, FolderOpenIcon, Gift, House, LayoutDashboard, LogOut, MessageCircle, Notebook01Icon, Plus, Settings, Store, Trophy, User, UserGroupIcon, Video, Wallet, type IconComponent } from "@/components/icons"

import * as React from "react"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"

import { useUser } from "@/components/providers/user-provider"
import { LogoutConfirmDialog } from "@/components/shared/logout-confirm-dialog"
import { useUnreadCount } from "@/lib/hooks/use-unread-count"
import { useOngoingCall } from "@/components/providers/call-provider"
import { useSidebarActivity } from "@/lib/hooks/use-sidebar-activity"
import { BRAND } from "@/lib/brand"
import { BrandLockup } from "@/components/shared/brand-lockup"

/**
 * Instructor sidebar — same 260px rail recipe as the student AppSidebar
 * (components/platform/app-sidebar.tsx): 40px rows, 20px duotone glyphs,
 * active row a `bg/chip` pill with a gold icon. The four cross-app
 * WorldStreet links collapse behind one disclosure so they stop competing
 * with teaching navigation.
 *
 * Faculty's rail follows institutional blueprint §16's Faculty Dashboard:
 * Overview (today's and upcoming classes), Calendar, My Students, My Courses,
 * Assignments, Course Materials, Live Classroom, Student Performance,
 * Earnings, WMA Partners, then Profile and Handbook; then Messages, Add
 * Course, Certificates, Analytics; then the Student Dashboard. A program's
 * own pages (its assignments and materials too) stay on My Courses. An approved marketplace seller (`seller`, owner
 * 2026-10-05) sees only the course tools they may use — My Courses, Add
 * Course, Profile, Settings — then the Marketplace and WMA Partners.
 */

type NavItem = {
  title: string
  href: string
  icon: IconComponent
  match?: (pathname: string) => boolean
}

const overview: NavItem = { title: "Overview", href: "/instructor", icon: House, match: (p) => p === "/instructor" }
const myStudents: NavItem = {
  title: "My Students",
  href: "/instructor/students",
  icon: UserGroupIcon,
  match: (p) => p.startsWith("/instructor/students"),
}
const myCourses: NavItem = {
  title: "My Courses",
  href: "/instructor/courses",
  icon: BookOpen,
  match: (p) =>
    p === "/instructor/courses" ||
    (p.startsWith("/instructor/courses/") && !p.endsWith("/new")),
}
const assignments: NavItem = {
  title: "Assignments",
  href: "/instructor/assignments",
  icon: ClipboardCheck,
  match: (p) => p.startsWith("/instructor/assignments"),
}
const materials: NavItem = {
  title: "Course Materials",
  href: "/instructor/materials",
  icon: FolderOpenIcon,
  match: (p) => p.startsWith("/instructor/materials"),
}
const performance: NavItem = {
  title: "Student Performance",
  href: "/instructor/performance",
  icon: ChartUpIcon,
  match: (p) => p.startsWith("/instructor/performance"),
}
const liveClassroom: NavItem = {
  title: "Live Classroom",
  href: "/instructor/meetings",
  icon: Video,
  match: (p) => p.startsWith("/instructor/meetings"),
}
const calendar: NavItem = {
  title: "Calendar",
  href: "/instructor/calendar",
  icon: CalendarDays,
  match: (p) => p.startsWith("/instructor/calendar"),
}
const earnings: NavItem = { title: "Earnings", href: "/instructor/earnings", icon: Wallet, match: (p) => p === "/instructor/earnings" }
const partners: NavItem = { title: "WMA Partners", href: "/dashboard/referrals", icon: Gift, match: (p) => p.startsWith("/dashboard/referrals") }
const profile: NavItem = { title: "Profile", href: "/instructor/profile", icon: User, match: (p) => p === "/instructor/profile" }
const handbook: NavItem = {
  title: "Handbook",
  href: "/instructor/handbook",
  icon: Notebook01Icon,
  match: (p) => p.startsWith("/instructor/handbook"),
}
const messages: NavItem = { title: "Messages", href: "/instructor/messages", icon: MessageCircle, match: (p) => p === "/instructor/messages" }
const addCourse: NavItem = { title: "Add Course", href: "/instructor/courses/new", icon: Plus, match: (p) => p === "/instructor/courses/new" }
const certificates: NavItem = {
  title: "Certificates",
  href: "/instructor/certificates",
  icon: Trophy,
  match: (p) => p.startsWith("/instructor/certificates"),
}
const analytics: NavItem = { title: "Analytics", href: "/instructor/analytics", icon: ChartLine, match: (p) => p === "/instructor/analytics" }
const settings: NavItem = { title: "Settings", href: "/instructor/settings", icon: Settings, match: (p) => p === "/instructor/settings" }

/** Faculty's main rail, in the order of institutional blueprint §16. */
const teachItems: NavItem[] = [
  overview,
  calendar,
  myStudents,
  myCourses,
  assignments,
  materials,
  liveClassroom,
  performance,
  earnings,
  partners,
  profile,
  handbook,
]

const connectItems: NavItem[] = [messages, addCourse, certificates, analytics]

/** A seller's whole rail: their courses, and where earnings and profile live. */
const sellerItems: NavItem[] = [myCourses, addCourse, profile, settings]

const worldstreetApps = [
  { title: "Crypto Dashboard", href: "https://www.worldstreetgold.com" },
  { title: "Shop", href: "https://shop.worldstreetgold.com" },
  { title: "Xtreme Live", href: "https://xtreme.worldstreetgold.com" },
  { title: "Social Platform", href: "https://social.worldstreetgold.com" },
]

function isActive(item: NavItem, pathname: string) {
  return item.match ? item.match(pathname) : pathname === item.href
}

/** Count/state pill on the right of a nav row. */
function NavBadge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode
  tone?: "neutral" | "brand" | "live"
}) {
  const tones = {
    neutral: "bg-ws-chip text-ws-muted",
    brand: "bg-ws-brand text-ws-brand-on",
    live: "bg-ws-success/15 text-ws-success",
  }
  return (
    <span
      className={`ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold tabular-nums ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

function NavRow({
  item,
  active,
  badge,
}: {
  item: NavItem
  active: boolean
  badge?: React.ReactNode
}) {
  const Icon = item.icon
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        render={<Link href={item.href} />}
        isActive={active}
        /* `!` overrides are deliberate: SidebarMenuButton's base cva sets
           `h-8` and `[&_svg]:size-4`; the system wants 40px hit targets and
           20px rail icons. */
        className="!h-10 gap-3 rounded-full px-3 text-[15px] font-medium transition-colors duration-[var(--ws-motion-fast)] data-[active=true]:bg-ws-chip data-[active=true]:font-semibold [&_svg]:!size-5"
      >
        <Icon
          size={20}
          strokeWidth={2}
          className={active ? "text-ws-gold" : "text-ws-muted"}
        />
        <span className="truncate">{item.title}</span>
        {badge}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

export function InstructorSidebar({ seller = false }: { seller?: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const user = useUser()
  const unreadCount = useUnreadCount()
  const hasOngoingCall = useOngoingCall()
  const { activeMeetings, invites } = useSidebarActivity()
  const [appsOpen, setAppsOpen] = React.useState(false)

  const userInitials =
    `${user.firstName?.[0] || ""}${user.lastName?.[0] || ""}`.toUpperCase() || "U"

  // Scheduled classes are in the list too: only count what is live now.
  const liveCount = activeMeetings.filter((m) => m.status === "active").length + invites.length

  const railItems = seller ? sellerItems : teachItems

  const badgeFor = (title: string): React.ReactNode => {
    if (title === "Messages") {
      if (hasOngoingCall) return <NavBadge tone="live">On call</NavBadge>
      return unreadCount > 0 ? <NavBadge tone="brand">{unreadCount > 99 ? "99+" : unreadCount}</NavBadge> : undefined
    }
    return title === "Live Classroom" && liveCount > 0 ? <NavBadge tone="live">{liveCount} live</NavBadge> : undefined
  }

  // Prefetch all navigation routes on mount for faster transitions
  React.useEffect(() => {
    const routes = seller
      ? sellerItems.map((i) => i.href)
      : [...teachItems.map((i) => i.href), ...connectItems.map((i) => i.href), "/dashboard"]
    routes.forEach((r) => router.prefetch(r))
  }, [router, seller])

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            {/* Brand mark matches the student sidebar: logo → public landing. */}
            <SidebarMenuButton
              size="lg"
              render={<Link href="/" aria-label={`${BRAND.name} home`} />}
              className="rounded-md transition-colors duration-[var(--ws-motion-fast)] hover:bg-ws-chip"
            >
              {/* Unified ecosystem lockup (05-screens): gold wsa-mark 26px +
                  "WorldStreet" Manrope SemiBold 15 + gold app eyebrow. */}
              <BrandLockup truncate />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent className="gap-1">
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {railItems.map((item) => (
                <NavRow key={item.title} item={item} active={isActive(item, pathname)} badge={badgeFor(item.title)} />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarSeparator />

        {!seller && (
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {connectItems.map((item) => (
                  <NavRow
                    key={item.title}
                    item={item}
                    active={isActive(item, pathname)}
                    badge={badgeFor(item.title)}
                  />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {!seller && <SidebarSeparator />}

        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <NavRow
                item={
                  seller
                    ? { title: "Marketplace", href: "/marketplace", icon: Store }
                    : { title: "Student Dashboard", href: "/dashboard", icon: LayoutDashboard }
                }
                active={false}
              />
              {/* Marketplace Creators reach WMA Partners here; faculty have it in their main rail (institutional blueprint §16) */}
              {seller && <NavRow item={partners} active={isActive(partners, pathname)} />}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {/* Cross-app links, collapsed behind one disclosure — a different
            product surface that shouldn't take four rows from teaching nav. */}
        <SidebarGroup className="group-data-[collapsible=icon]:hidden mt-auto">
          <SidebarGroupContent>
            <button
              type="button"
              onClick={() => setAppsOpen((v) => !v)}
              aria-expanded={appsOpen}
              className="flex h-10 w-full items-center gap-2 rounded-full px-3 text-[13px] font-medium text-ws-muted transition-colors duration-[var(--ws-motion-fast)] hover:bg-ws-chip hover:text-ws-primary"
            >
              <span>WorldStreet apps</span>
              <ChevronDown
                size={14}
                strokeWidth={2}
                className={`ml-auto transition-transform duration-[var(--ws-motion-base)] ${appsOpen ? "rotate-180" : ""}`}
              />
            </button>
            {appsOpen && (
              <SidebarMenu className="mt-1">
                {worldstreetApps.map((app) => (
                  <SidebarMenuItem key={app.title}>
                    <SidebarMenuButton
                      render={<a href={app.href} target="_blank" rel="noopener noreferrer" />}
                      className="!h-10 rounded-full px-3 text-[13px] text-ws-muted"
                    >
                      <span className="truncate">{app.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            )}
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarSeparator />
        <SidebarMenu>
          <SidebarMenuItem>
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <Link
                href="/instructor/profile"
                className="flex min-w-0 items-center gap-2 rounded-full transition-opacity hover:opacity-80"
              >
                <Avatar className="h-7 w-7 shrink-0">
                  {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
                  <AvatarFallback className="bg-ws-chip text-xs text-ws-primary">
                    {userInitials}
                  </AvatarFallback>
                </Avatar>
                <div className="grid min-w-0 flex-1 text-left leading-tight">
                  <span className="truncate text-xs font-medium text-ws-primary">
                    {user.firstName} {user.lastName}
                  </span>
                  <span className="truncate text-[10px] text-ws-subtle">{user.email}</span>
                </div>
              </Link>
              <div className="flex shrink-0 items-center">
                <LogoutConfirmDialog>
                  {(openLogout) => (
                    <button
                      type="button"
                      onClick={openLogout}
                      aria-label="Log out"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-ws-muted transition-colors duration-[var(--ws-motion-fast)] hover:bg-ws-chip hover:text-ws-primary"
                    >
                      <LogOut size={16} strokeWidth={2} />
                    </button>
                  )}
                </LogoutConfirmDialog>
              </div>
            </div>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  )
}
