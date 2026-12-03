"use client"
import { Glyph, MenuIcon, Search01Icon } from "@/components/icons"

import Link from "next/link"
import { usePathname } from "next/navigation"

import { useSidebar } from "@/components/ui/sidebar"
import { AcademyLogo } from "@/components/shared/academy-logo"
import { PlatformSwitcher } from "@/components/platform/platform-switcher"
import { isActive, primaryItems, type NavItem } from "@/components/platform/app-sidebar"
import { cn } from "@/lib/utils"

/** The rail's own rows, so the bar and the rail can't drift apart. */
const HOME = primaryItems.find((i) => i.href === "/dashboard") as NavItem
const PROGRAMS = primaryItems.find((i) => i.href === "/dashboard/my-courses") as NavItem

const TAB =
  "flex size-12 shrink-0 items-center justify-center rounded-full outline-none transition-[background-color,color,box-shadow,scale] duration-[var(--ws-motion-base)] ease-(--cx-spring-bouncy) focus-visible:ring-2 focus-visible:ring-sidebar-ring active:scale-90 motion-reduce:transition-none motion-reduce:active:scale-100"
/** Pressed into the bar, as in Owen's picture: a sunken circle, the icon green. */
const TAB_ACTIVE =
  "bg-surface-sunken text-foreground shadow-[inset_0_2px_5px_rgb(0_0_0/0.09),0_1px_0_white] ring-1 ring-black/[0.05]"
const TAB_IDLE = "text-muted-foreground hover:text-foreground"

// The search sheet listens for ⌘K (command-search.tsx), like the top bar's search pill.
const openSearch = () =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }))

/**
 * Phone taskbar, the sidebar's mobile twin (Owen's picture, 2026-12-01): Home,
 * Search, the Academy mark (opens the dock above the bar: Vivid and the other
 * platforms, Owen's second picture), My programs and Menu (the full rail as a
 * drawer). Icons only, a compact centred capsule; pages clear it with `pb-24`.
 */
export function PlatformBottomNav() {
  const pathname = usePathname()
  const { openMobile, setOpenMobile } = useSidebar()

  const tab = (item: NavItem) => {
    const active = isActive(item, pathname)
    return (
      <Link
        href={item.href}
        aria-label={item.title}
        aria-current={active ? "page" : undefined}
        className={cn(TAB, active ? TAB_ACTIVE : TAB_IDLE)}
      >
        <Glyph icon={item.icon} tone={active ? "gradient" : "current"} className="size-[22px]" />
      </Link>
    )
  }

  return (
    <nav aria-label="Primary" className="safe-area-bottom pointer-events-none fixed inset-x-3 bottom-3 z-50 md:hidden">
      <div className="pointer-events-auto mx-auto flex w-fit items-center gap-2.5 rounded-full bg-card p-1.5 shadow-[0_18px_40px_-16px_rgb(0_0_0/0.28),0_4px_12px_-6px_rgb(0_0_0/0.12),inset_0_1px_0_white] ring-1 ring-black/[0.07]">
        {tab(HOME)}

        <button type="button" onClick={openSearch} aria-label="Search" className={cn(TAB, TAB_IDLE)}>
          <Glyph icon={Search01Icon} tone="current" className="size-[22px]" />
        </button>

        <PlatformSwitcher
          trigger={
            <button
              type="button"
              aria-label="Academy, switch platforms"
              className="flex size-12 shrink-0 items-center justify-center rounded-full bg-(image:--ac-cta-gradient) text-white shadow-cta outline-none transition-[scale,box-shadow] duration-[var(--ws-motion-base)] ease-(--cx-spring-bouncy) focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 active:scale-90 data-[popup-open]:scale-95 motion-reduce:transition-none"
            >
              <AcademyLogo size={24} />
            </button>
          }
        />

        {tab(PROGRAMS)}

        {/* Everything else: the rail itself, as a drawer (the bar sits inside SidebarProvider). */}
        <button
          type="button"
          onClick={() => setOpenMobile(true)}
          aria-label="Menu"
          aria-haspopup="dialog"
          aria-expanded={openMobile}
          className={cn(TAB, openMobile ? TAB_ACTIVE : TAB_IDLE)}
        >
          <Glyph icon={MenuIcon} tone={openMobile ? "gradient" : "current"} className="size-[22px]" />
        </button>
      </div>
    </nav>
  )
}
