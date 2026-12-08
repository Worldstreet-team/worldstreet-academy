"use client"
import { Glyph, MenuIcon, Search01Icon } from "@/components/icons"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { useSidebar } from "@/components/ui/sidebar"
import { isActive, primaryItems, type NavItem } from "@/components/platform/app-sidebar"
import { WsDock } from "@/ws/nav/dock"

/** The rail's own rows, so the bar and the rail can't drift apart. */
const HOME = primaryItems.find((i) => i.href === "/dashboard") as NavItem
const PROGRAMS = primaryItems.find((i) => i.href === "/dashboard/my-courses") as NavItem

// The search sheet listens for ⌘K (command-search.tsx), like the top bar's search pill.
const openSearch = () =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))

/** Where the page has its own bottom bar or is a full-screen player: the course page's action bar, lessons, exams. */
const NO_DOCK = /^\/dashboard\/courses\/[^/]+(\/learn\/|\/exam|$)/

/**
 * Phone taskbar: the shared WorldStreet dock (ws/nav). Home and Search left, My programs and Menu (the full rail
 * as a drawer) right, the round WorldStreet button between them opening the platform switcher. Pages clear it
 * with `pb-24`; a page with its own bottom bar or player hides it (NO_DOCK).
 */
export function PlatformBottomNav() {
  const pathname = usePathname()
  const { openMobile, setOpenMobile } = useSidebar()
  if (NO_DOCK.test(pathname)) return null

  const row = (item: NavItem) => ({
    href: item.href,
    label: item.title,
    icon: <Glyph icon={item.icon} tone="current" />,
    active: isActive(item, pathname),
  })
  // Search and Menu are actions, not pages: the dock links to a hash and the click is taken over.
  const action = (href: string, label: string, icon: React.ReactNode, run: () => void, active = false) => ({
    href,
    label,
    icon,
    active,
    onClick: (e: React.MouseEvent) => {
      e.preventDefault()
      run()
    },
  })

  return (
    <WsDock
      current="academy"
      name="Academy"
      homeHref="/dashboard"
      linkAs={Link}
      items={[
        row(HOME),
        action("#search", "Search", <Glyph icon={Search01Icon} tone="current" />, openSearch),
        // "My programs" is long for a dock label.
        { ...row(PROGRAMS), label: "Programs" },
        action("#menu", "Menu", <Glyph icon={MenuIcon} tone="current" />, () => setOpenMobile(true), openMobile),
      ]}
    />
  )
}
