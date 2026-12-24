"use client"
import { BookOpen, CalendarDays, CircleDollarSign, ClipboardCheck, GraduationCap, HandshakeIcon, House, Inbox, LayoutDashboard, LogOut, ReceiptText, ShieldCheck, Star, Store, UserCheck, Users, Video, Wallet, type IconComponent } from "@/components/icons"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect } from "react"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
} from "@/components/ui/sidebar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { ThemeToggle } from "@/components/theme-toggle"

import { useUser } from "@/components/providers/user-provider"
import { LogoutConfirmDialog } from "@/components/shared/logout-confirm-dialog"
import { BRAND } from "@/lib/brand"
import { BrandLockup } from "@/components/shared/brand-lockup"
import { isSuperAdmin } from "@/lib/admin-levels"

/**
 * Admin rail — mirrors the platform sidebar recipe (app-sidebar.tsx): 40px
 * pill rows, 20px duotone glyphs, `bg/chip` active pill with a gold icon.
 */

/** Menu sections, in the order they show. */
const GROUPS = ["Overview", "Money", "People", "Programs", "Tutors and partners"] as const

type NavItem = {
  title: string
  href: string
  group: (typeof GROUPS)[number]
  icon: IconComponent
  match?: (pathname: string) => boolean
}

const manageItems: NavItem[] = [
  {
    title: "Overview",
    href: "/admin",
    group: "Overview",
    icon: House,
    match: (p) => p === "/admin",
  },
  {
    title: "Tutor applications",
    href: "/admin/applications",
    group: "Tutors and partners",
    icon: Inbox,
    match: (p) => p.startsWith("/admin/applications"),
  },
  {
    title: "Users",
    href: "/admin/users",
    group: "People",
    icon: Users,
    match: (p) => p.startsWith("/admin/users"),
  },
  {
    title: "Payments",
    href: "/admin/payments",
    group: "Money",
    icon: Wallet,
    match: (p) => p.startsWith("/admin/payments") && !p.startsWith("/admin/payments/espee"),
  },
  {
    title: "Transfer payments",
    href: "/admin/payments/espee",
    group: "Money",
    icon: ReceiptText,
    match: (p) => p.startsWith("/admin/payments/espee"),
  },
  {
    title: "Instructor pay",
    href: "/admin/instructor-pay",
    group: "Money",
    icon: CircleDollarSign,
    match: (p) => p.startsWith("/admin/instructor-pay"),
  },
  {
    title: "Courses",
    href: "/admin/courses",
    group: "Programs",
    icon: BookOpen,
    match: (p) => p.startsWith("/admin/courses"),
  },
  {
    title: "Marketplace Creators",
    href: "/admin/sellers",
    group: "Tutors and partners",
    icon: Store,
    match: (p) => p.startsWith("/admin/sellers"),
  },
  {
    title: "Partners",
    href: "/admin/partners",
    group: "Tutors and partners",
    icon: HandshakeIcon,
    match: (p) => p.startsWith("/admin/partners"),
  },
  {
    title: "Enrollments",
    href: "/admin/enrollments",
    group: "People",
    icon: GraduationCap,
    match: (p) => p.startsWith("/admin/enrollments") && !p.startsWith("/admin/enrollments/paid"),
  },
  {
    title: "Paid learners",
    href: "/admin/enrollments/paid",
    group: "People",
    icon: UserCheck,
    match: (p) => p.startsWith("/admin/enrollments/paid"),
  },
  {
    title: "Cohorts",
    href: "/admin/cohorts",
    group: "Programs",
    icon: CalendarDays,
    match: (p) => p.startsWith("/admin/cohorts"),
  },
  {
    title: "Live classes",
    href: "/admin/classes",
    group: "Programs",
    icon: Video,
    match: (p) => p.startsWith("/admin/classes"),
  },
  {
    title: "Reviews",
    href: "/admin/reviews",
    group: "Programs",
    icon: Star,
    match: (p) => p.startsWith("/admin/reviews"),
  },
  {
    title: "Exams",
    href: "/admin/exams",
    group: "Programs",
    icon: ClipboardCheck,
    match: (p) => p.startsWith("/admin/exams"),
  },
]

/** Super admins only; spliced in after Users at render time. */
const teamItem: NavItem = {
  title: "Team",
  href: "/admin/team",
  group: "People",
  icon: ShieldCheck,
  match: (p) => p.startsWith("/admin/team"),
}


function isActive(item: NavItem, pathname: string) {
  if (item.match) return item.match(pathname)
  return pathname === item.href
}

function NavRow({ item, active }: { item: NavItem; active: boolean }) {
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
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

export function AdminSidebar() {
  const pathname = usePathname()
  const router = useRouter()
  const user = useUser()

  const userInitials =
    `${user.firstName?.[0] || ""}${user.lastName?.[0] || ""}`.toUpperCase() || "A"

  const superAdmin = isSuperAdmin(user)
  const items = superAdmin
    ? manageItems.flatMap((item) => (item.href === "/admin/users" ? [item, teamItem] : [item]))
    : // Transfer receipts are the super admin's to reconcile (CTO, 2026-11-08).
      // 2026-12-14 (Owen): so is what people paid; regular admins see headcounts, not money.
      manageItems.filter((item) => !item.href.startsWith("/admin/payments"))

  // Prefetch all navigation routes on mount for faster transitions
  useEffect(() => {
    items.forEach((item) => router.prefetch(item.href))
  }, [router, items])

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              render={<Link href="/admin" />}
              className="rounded-md transition-colors duration-[var(--ws-motion-fast)] hover:bg-ws-chip"
            >
              {/* Unified ecosystem lockup (05-screens): gold wsa-mark 26px +
                  "WorldStreet" Manrope SemiBold 15 + gold app eyebrow. */}
              <BrandLockup truncate eyebrow={superAdmin ? "Super admin" : "Admin"} alt={BRAND.name} />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {GROUPS.map((group) => {
          const rows = items.filter((item) => item.group === group)
          if (rows.length === 0) return null
          return (
            <SidebarGroup key={group} className="py-1">
              {group !== "Overview" && <SidebarGroupLabel>{group}</SidebarGroupLabel>}
              <SidebarGroupContent>
                <SidebarMenu>
                  {rows.map((item) => (
                    <NavRow key={item.title} item={item} active={isActive(item, pathname)} />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )
        })}
      </SidebarContent>

      <SidebarFooter>
        <SidebarSeparator />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link href="/dashboard" />}
              className="!h-10 gap-3 rounded-full px-3 text-[15px] font-medium transition-colors duration-[var(--ws-motion-fast)] [&_svg]:!size-5"
            >
              <LayoutDashboard size={20} strokeWidth={2} className="text-ws-muted" />
              <span className="truncate">Student Dashboard</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              render={<Link href="/instructor" />}
              className="!h-10 gap-3 rounded-full px-3 text-[15px] font-medium transition-colors duration-[var(--ws-motion-fast)] [&_svg]:!size-5"
            >
              <GraduationCap size={20} strokeWidth={2} className="text-ws-muted" />
              <span className="truncate">Instructor Portal</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <div className="flex items-center justify-between px-2 py-1.5">
              <div className="flex items-center gap-2 min-w-0">
                <Avatar className="h-7 w-7 shrink-0">
                  {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt={user.firstName} />}
                  <AvatarFallback className="bg-ws-chip text-xs text-ws-primary">
                    {userInitials}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left leading-tight min-w-0">
                  <span className="truncate text-xs font-medium text-ws-primary">
                    {user.firstName} {user.lastName}
                  </span>
                  <span className="truncate text-[10px] text-ws-subtle">
                    {user.email}
                  </span>
                </div>
              </div>
              <ThemeToggle />
            </div>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <LogoutConfirmDialog>
              {(openLogout) => (
                <SidebarMenuButton
                  render={<button type="button" onClick={openLogout} />}
                  className="!h-10 gap-3 rounded-full px-3 text-[15px] font-medium transition-colors duration-[var(--ws-motion-fast)] [&_svg]:!size-5"
                >
                  <LogOut size={20} strokeWidth={2} className="text-ws-muted" />
                  <span className="truncate">Log out</span>
                </SidebarMenuButton>
              )}
            </LogoutConfirmDialog>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  )
}
