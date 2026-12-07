"use client"
import { BookOpen, ChartLine, House, Plus, Settings, Store, User, type IconComponent } from "@/components/icons"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"


type BottomNavItem = {
  title: string
  href: string
  icon: IconComponent
  match?: (pathname: string) => boolean
}

const navItems: BottomNavItem[] = [
  {
    title: "Overview",
    href: "/instructor",
    icon: House,
    match: (p: string) => p === "/instructor",
  },
  {
    title: "Courses",
    href: "/instructor/courses",
    icon: BookOpen,
    match: (p: string) =>
      p === "/instructor/courses" ||
      (p.startsWith("/instructor/courses/") && !p.endsWith("/new")),
  },
  // CTA placeholder — rendered separately
  {
    title: "Analytics",
    href: "/instructor/analytics",
    icon: ChartLine,
    match: (p: string) => p === "/instructor/analytics",
  },
  {
    title: "Settings",
    href: "/instructor/settings",
    icon: Settings,
    match: (p: string) => p === "/instructor/settings",
  },
]

/**
 * An approved marketplace seller's bar (owner 2026-10-05): their courses and
 * profile, Add Course in the middle, then settings (earnings) and the
 * marketplace — no faculty-only Overview or Analytics.
 */
const sellerNavItems: BottomNavItem[] = [
  navItems[1],
  {
    title: "Profile",
    href: "/instructor/profile",
    icon: User,
    match: (p: string) => p === "/instructor/profile",
  },
  navItems[3],
  {
    title: "Marketplace",
    href: "/marketplace",
    icon: Store,
  },
]

export function InstructorBottomNav({ seller = false }: { seller?: boolean }) {
  const pathname = usePathname()

  const items = seller ? sellerNavItems : navItems
  const left = items.slice(0, 2)
  const right = items.slice(2)

  const renderItem = (item: BottomNavItem) => {
    const active = item.match?.(pathname) ?? pathname === item.href
    const Icon = item.icon
    return (
      <Link
        key={item.title}
        href={item.href}
        className={cn(
          "flex min-h-11 flex-col items-center justify-center gap-0.5 px-3 py-1.5 text-[10px] transition-colors duration-[var(--ws-duration-fast)]",
          active
            ? "font-medium text-brand-text"
            : "text-fg-muted hover:text-fg"
        )}
      >
        <Icon size={20} strokeWidth={2} />
        <span>{item.title}</span>
      </Link>
    )
  }

  return (
    <nav className="safe-area-bottom fixed inset-x-0 bottom-0 z-50 border-t border-line-subtle bg-surface-elevated md:hidden">
      <div className="flex items-end justify-around px-2 pb-2 pt-1">
        {left.map(renderItem)}

        {/* Center CTA button */}
        <Link
          href="/instructor/courses/new"
          className="-mt-5 flex flex-col items-center gap-0.5"
        >
          <div className="flex h-13 w-13 items-center justify-center rounded-full bg-brand-solid text-brand-on-solid ring-4 ring-surface-elevated transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90">
            <Plus size={22} strokeWidth={2} />
          </div>
          <span className="mt-0.5 text-[10px] font-medium text-fg">
            Add Course
          </span>
        </Link>

        {right.map(renderItem)}
      </div>
    </nav>
  )
}
