"use client"
import { ArrowDown01Icon, ArrowLeftIcon, ChevronsUpDownIcon, Glyph, Icon, Settings01Icon } from "@/components/icons"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"

import { Popover, PopoverPortal, PopoverPositioner, PopoverTrigger } from "@/components/ui/popover"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useUser } from "@/components/providers/user-provider"
import { AcademyLogo } from "@/components/shared/academy-logo"
import {
  VIVID_CHAT_URL,
  WORLDSTREET_PLATFORMS,
  readRecentPlatforms,
  recordRecentPlatform,
  type WorldStreetPlatform,
} from "@/lib/worldstreet-platforms"
import { cn } from "@/lib/utils"
import { WS_PLATFORM_LOGOS } from "@/ws/platform-switcher-logos"

const TITLE = "Switch platform"
/** Two rows of four before "See all". */
const FIRST = 8
const VIVID_QUESTION = "Which course fits me?"

/** Each platform's own logo, the set every WorldStreet switcher shows (Owen, 4 Dec 2026). The shared set says xtream. */
const logoOf = (p: WorldStreetPlatform): string | undefined => WS_PLATFORM_LOGOS[p.id === "xtreme" ? "xtream" : p.id]

/** `--i` staggers the entrance in globals.css ("Platform switcher motion"). */
const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties

/**
 * One platform: a round tile with its glyph in its own colour, the name
 * under it (Owen's mock-up, 2026-12-01). Links open in this tab, one Clerk
 * session across them, like an app switcher.
 */
function Tile({ platform: p, i, filled = false }: { platform: WorldStreetPlatform; i: number; filled?: boolean }) {
  if (filled) return <FilledTile platform={p} i={i} />
  return (
    <li data-switch-row style={stagger(i)}>
      <a
        href={p.href}
        onClick={() => recordRecentPlatform(p.id)}
        style={p.color ? ({ "--p": p.color } as React.CSSProperties) : undefined}
        className="group/tile flex flex-col items-center gap-1.5 rounded-[16px] px-0.5 pb-1.5 pt-1 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <span data-switch-chip className="flex">
          <span className="flex size-14 items-center justify-center rounded-full bg-card shadow-[0_1px_2px_rgb(0_0_0/0.05),0_6px_14px_-8px_rgb(0_0_0/0.18)] ring-1 ring-black/[0.06] transition-[translate,scale,background-color,box-shadow] duration-[var(--ws-duration-slow)] ease-(--ease-standard) group-hover/tile:-translate-y-1 group-hover/tile:bg-[color-mix(in_oklab,var(--p,var(--color-green-600))_9%,white)] group-hover/tile:ring-[color-mix(in_oklab,var(--p,var(--color-green-600))_32%,transparent)] group-focus-visible/tile:bg-[color-mix(in_oklab,var(--p,var(--color-green-600))_9%,white)] group-active/tile:scale-95 motion-reduce:transition-colors motion-reduce:group-hover/tile:translate-y-0">
            {logoOf(p) ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URI
              <img src={logoOf(p)} alt="" className="size-7 object-contain" />
            ) : p.icon ? (
              <Icon icon={p.icon} tone="current" className="size-6 text-(--p)" />
            ) : (
              // The hub's gold W: the one place WorldStreet gold appears in the Academy.
              <Image src="/brand/wsa-mark.png" alt="" width={24} height={24} className="size-6 object-contain" />
            )}
          </span>
        </span>
        <span className="max-w-full truncate text-[12px] font-medium text-foreground/75 transition-colors group-hover/tile:text-foreground">
          {p.name}
        </span>
      </a>
    </li>
  )
}

/**
 * The phone dock's tile (Owen's picture, 2026-12-01): the circle filled with the
 * platform's colour, its glyph in white, a white rim lifting it off the card.
 */
function FilledTile({ platform: p, i }: { platform: WorldStreetPlatform; i: number }) {
  return (
    <li data-switch-row style={stagger(i)}>
      <a
        href={p.href}
        onClick={() => recordRecentPlatform(p.id)}
        className="group/tile flex flex-col items-center gap-1.5 rounded-[16px] px-0.5 pb-1 pt-1 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
      >
        <span data-switch-chip className="flex">
          <span
            style={{ backgroundColor: logoOf(p) ? "#FFFFFF" : (p.color ?? "#1C1917") }}
            className="flex size-[60px] items-center justify-center rounded-full shadow-[0_8px_18px_-8px_rgb(0_0_0/0.35)] ring-[3px] ring-white transition-[translate,scale] duration-[var(--ws-duration-slow)] ease-(--ease-standard) group-active/tile:scale-90 motion-reduce:transition-none"
          >
            {logoOf(p) ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URI
              <img src={logoOf(p)} alt="" className="size-8 object-contain" />
            ) : p.icon ? (
              <Icon icon={p.icon} tone="white" className="size-7" />
            ) : (
              <Image src="/brand/wsa-mark.png" alt="" width={28} height={28} className="size-7 object-contain" />
            )}
          </span>
        </span>
        <span className="max-w-full truncate text-[12.5px] font-medium text-foreground/80">{p.name}</span>
      </a>
    </li>
  )
}

function Section({ label, i, children }: { label?: string; i: number; children: React.ReactNode }) {
  return (
    <section className="mt-3 first:mt-0">
      {label && (
        <h3 data-switch-row style={stagger(i)} className="px-1 pb-1.5 text-[12px] font-medium text-muted-foreground">{label}</h3>
      )}
      <ul className="grid grid-cols-4 gap-x-1 gap-y-0.5">{children}</ul>
    </section>
  )
}

/** The hub's Vivid chat: a fresh chat, or one with an Academy question waiting in the box. */
function AskVivid({ i }: { i: number }) {
  return (
    <div data-switch-row style={stagger(i)} className="mt-3 border-t border-border/70 px-1 pt-3">
      <div className="flex items-center gap-2.5">
        <span className="flex size-9 items-center justify-center rounded-full bg-(image:--ac-cta-gradient)">
          <Icon icon="sparkle" tone="white" className="size-[18px]" />
        </span>
        <span className="text-[15px] font-semibold text-foreground">Ask Vivid</span>
      </div>
      <VividLinks className="mt-2.5" />
    </div>
  )
}

function VividLinks({ className }: { className?: string }) {
  return (
      <div className={cn("flex items-center gap-2", className)}>
        <a
          href={VIVID_CHAT_URL}
          className="flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] bg-surface-default px-3 text-[13px] font-semibold text-foreground outline-none transition-colors hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Icon icon="plus" tone="current" className="size-4" />
          New chat
        </a>
        <a
          href={`${VIVID_CHAT_URL}?q=${encodeURIComponent(VIVID_QUESTION)}`}
          className="flex h-10 min-w-0 flex-1 items-center rounded-[12px] px-3 text-[13px] text-muted-foreground outline-none ring-1 ring-border transition-[color,box-shadow] hover:text-foreground hover:ring-(--color-green-300) focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <span className="truncate">{VIVID_QUESTION}</span>
        </a>
      </div>
  )
}

/**
 * The switcher's body, shared by the desktop panel and the phone sheet:
 * where you are, where you've been, every other platform, then Vivid.
 * It mounts on open, so each open reads the latest "recently" list.
 */
function SwitchPanel({ homeHref }: { homeHref: string }) {
  const [recent] = React.useState(readRecentPlatforms)
  const [all, setAll] = React.useState(false)
  const others = WORLDSTREET_PLATFORMS.filter((p) => !recent.includes(p))
  const shown = all ? others : others.slice(0, FIRST)
  // Tiles revealed by "See all" stagger from zero: the panel is already open.
  const base = 1 + recent.length
  const indexOf = (n: number) => (n < FIRST ? base + n : n - FIRST)
  const end = base + Math.min(others.length, FIRST)

  return (
    <>
      {/* Recently visited first, at the very top (Owen's page note, 7 Dec 2026). This device's own list:
          it fills as you open platforms from here, so a first-time visitor starts with "You're on". */}
      {recent.length > 0 && (
        <Section label="Recently visited" i={0}>
          {recent.map((p, n) => (
            <Tile key={p.id} platform={p} i={n} />
          ))}
        </Section>
      )}

      {/* The logo opens this panel now, so its old job (going home) lives here (Owen, 7 Dec 2026). */}
      <Link
        href={homeHref}
        data-switch-row
        style={stagger(recent.length)}
        className={cn("flex items-center gap-3 rounded-[16px] p-1 outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-sidebar-ring", recent.length > 0 && "mt-4")}
      >
        <span data-switch-chip className="flex">
          <AcademyLogo variant="tile" size={44} />
        </span>
        <span className="grid flex-1 leading-[1.25]">
          <span className="text-[12px] text-muted-foreground">You&apos;re on</span>
          <span className="text-[17px] font-semibold text-foreground" translate="no">Academy</span>
        </span>
        <span className="pr-2 text-[12px] font-medium text-muted-foreground">{homeHref === "/" ? "Home" : "Dashboard"}</span>
      </Link>

      <Section label="More from WorldStreet" i={base}>
        {shown.map((p, n) => (
          <Tile key={p.id} platform={p} i={indexOf(n)} />
        ))}
      </Section>

      {others.length > FIRST && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          aria-expanded={all}
          data-switch-row
          style={stagger(end)}
          className="mt-2 flex min-h-11 w-full items-center justify-between rounded-[14px] bg-surface-default px-3.5 text-[13px] font-medium text-foreground/80 outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          {all ? "Show fewer" : "All platforms"}
          <Glyph
            icon={ArrowDown01Icon}
            tone="current"
            className={cn("size-4 transition-[rotate] duration-[var(--ws-duration-standard)]", all && "rotate-180")}
          />
        </button>
      )}

      <AskVivid i={end + 1} />
    </>
  )
}

/** Two rows of four in the dock, whether or not there's a "Jump back in" row. */
const DOCK_FIRST = 4

/**
 * The phone dock over the taskbar (Owen's picture, 2026-12-01): Vivid first,
 * "Jump back in" (this device's recent platforms), the other platforms, then
 * a way back to the hub and "All platforms". The hub has its own button, so
 * it isn't a tile here. Mounts on open, like SwitchPanel.
 */
function DockPanel() {
  const user = useUser()
  const [recent] = React.useState(readRecentPlatforms)
  const [all, setAll] = React.useState(false)
  const hub = WORLDSTREET_PLATFORMS[0]
  const others = WORLDSTREET_PLATFORMS.filter((p) => p !== hub && !recent.includes(p))
  const first = recent.length ? DOCK_FIRST : DOCK_FIRST * 2
  const shown = all ? others : others.slice(0, first)
  const base = 2 + recent.length
  const end = base + Math.min(others.length, first)
  const initials = `${user.firstName?.[0] || ""}${user.lastName?.[0] || ""}`.toUpperCase() || "U"
  const PILL =
    "flex h-11 items-center gap-2 rounded-full bg-surface-default px-4 text-[13px] font-semibold text-foreground outline-none transition-colors hover:bg-foreground/[0.07] focus-visible:ring-2 focus-visible:ring-sidebar-ring"

  return (
    <>
      <div data-switch-row style={stagger(0)} className="flex items-center gap-3">
        <span data-switch-chip className="flex size-10 shrink-0 items-center justify-center rounded-full bg-(image:--ac-cta-gradient)">
          <Icon icon="sparkle" tone="white" className="size-5" />
        </span>
        <span className="flex-1 text-[17px] font-semibold text-foreground">Ask Vivid</span>
        <Link
          href="/dashboard/settings"
          aria-label="Settings"
          className="flex size-10 items-center justify-center rounded-full bg-surface-default text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Glyph icon={Settings01Icon} tone="current" className="size-[18px]" />
        </Link>
        <Link href="/dashboard/profile" aria-label="Profile" className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
          <Avatar className="size-10 ring-1 ring-border">
            {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" />}
            <AvatarFallback className="bg-(--color-green-50) text-[12px] font-semibold text-(--color-green-800)">{initials}</AvatarFallback>
          </Avatar>
        </Link>
      </div>

      <div data-switch-row style={stagger(1)}>
        <VividLinks className="mt-3" />
      </div>

      {recent.length > 0 && (
        <>
          <h3 data-switch-row style={stagger(2)} className="mt-5 px-1 text-[17px] font-semibold text-foreground">
            Jump back in
          </h3>
          <ul className="mt-2 grid grid-cols-4 gap-x-1">
            {recent.map((p, n) => (
              <Tile key={p.id} platform={p} i={2 + n} filled />
            ))}
          </ul>
          <hr className="mx-1 mt-3 border-border/80" />
        </>
      )}

      <Section label={recent.length ? undefined : "Platforms on WorldStreet"} i={base}>
        {shown.map((p, n) => (
          <Tile key={p.id} platform={p} i={n < first ? base + n : n - first} filled />
        ))}
      </Section>

      <div data-switch-row style={stagger(end)} className="mt-3 flex flex-wrap gap-2">
        <a href={hub.href} className={PILL}>
          <Glyph icon={ArrowLeftIcon} tone="current" className="size-4" />
          Back to WorldStreet
        </a>
        {others.length > first && (
          <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className={PILL}>
            <Icon icon="grid" tone="current" className="size-4" />
            {all ? "Fewer platforms" : "All platforms"}
          </button>
        )}
      </div>
    </>
  )
}

/**
 * The phone dock: the taskbar's centre button opens it above the bar (Owen's picture, 2026-12-01).
 * The rail's "Academy · Switch platform" pill is gone (Owen, 7 Dec 2026): the logo in the top bar switches.
 */
export function PlatformSwitcher({ trigger }: { trigger: React.ReactElement }) {
  const [open, setOpen] = React.useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={trigger} />
      <PopoverPortal>
        {/* Dims the page, not the taskbar (z-50) the dock grows out of. */}
        <PopoverPrimitive.Backdrop className="fixed inset-0 z-40 bg-black/15 transition-opacity duration-[var(--ws-duration-standard)] data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <PopoverPositioner side="top" align="center" sideOffset={12} collisionPadding={12}>
          <PopoverPrimitive.Popup className="ac-switch-pop flex max-h-(--available-height) w-[min(24rem,calc(100vw-24px))] origin-(--transform-origin) flex-col rounded-[32px] bg-popover bg-[linear-gradient(180deg,var(--color-green-50),transparent_110px)] px-4 pb-4 pt-2.5 text-popover-foreground shadow-[0_28px_60px_-18px_rgb(8_68_42/0.3),0_10px_24px_-12px_rgb(0_0_0/0.18)] outline-none ring-1 ring-black/[0.07]">
            <div aria-hidden className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/20" />
            <PopoverPrimitive.Title className="sr-only">{TITLE}</PopoverPrimitive.Title>
            <div className="-mx-1 min-h-0 overflow-y-auto px-1">
              <DockPanel />
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPositioner>
      </PopoverPortal>
    </Popover>
  )
}

/**
 * The platform switcher (Owen, 7 Dec 2026): the platform's own logo at the top left of every top nav, with a
 * chevron so people can see it opens. A chevron, not Google's six-dot grid: the logo is the trigger, and a
 * grid icon beside it would be a second control for the same thing. The panel itself is the tile grid.
 */
export function PlatformSwitcherBar({
  children,
  homeHref,
  className,
  chevron = "down",
}: {
  /** The logo: the Academy tile in the app bar, the full lockup on the public pages. */
  children: React.ReactNode
  /** Where "You're on Academy" goes: the logo used to link there. */
  homeHref: string
  className?: string
  /** "updown" = the stacked chevrons most apps use for a switcher (the rail's title). */
  chevron?: "down" | "updown"
}) {
  const [open, setOpen] = React.useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Academy, switch platforms"
            title="Switch platforms"
            className={cn(
              "group/bar inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl pl-1.5 pr-1.5 outline-none transition-colors duration-[var(--ws-duration-fast)] hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-foreground/[0.06]",
              className,
            )}
          >
            {children}
            <Glyph
              icon={chevron === "updown" ? ChevronsUpDownIcon : ArrowDown01Icon}
              tone="current"
              className={cn(
                "size-4 text-muted-foreground transition-[rotate,color] duration-[var(--ws-duration-standard)] group-hover/bar:text-foreground",
                chevron === "down" && "group-data-[popup-open]/bar:rotate-180",
              )}
            />
          </button>
        }
      />
      <SwitcherPopup homeHref={homeHref} />
    </Popover>
  )
}

/** The switcher panel under its anchor: the trigger by default, or another element (the account picture). */
function SwitcherPopup({
  homeHref,
  anchor,
  align = "start",
}: {
  homeHref: string
  anchor?: React.RefObject<HTMLElement | null>
  align?: "start" | "end"
}) {
  return (
    <PopoverPortal>
      <PopoverPositioner side="bottom" align={align} anchor={anchor} sideOffset={9} collisionPadding={8}>
        {/* Keyboard opens focus the first row; a click or tap leaves no focus ring on it. */}
        <PopoverPrimitive.Popup
          initialFocus={(type) => type === "keyboard"}
          className="ac-switch-pop flex max-h-(--available-height) w-[min(22rem,calc(100vw-16px))] origin-(--transform-origin) flex-col rounded-[24px] bg-popover bg-[linear-gradient(180deg,var(--color-green-50),transparent_110px)] p-3.5 text-popover-foreground shadow-[0_28px_60px_-18px_rgb(8_68_42/0.28),0_10px_24px_-12px_rgb(0_0_0/0.16)] outline-none ring-1 ring-black/[0.07]">
          <PopoverPrimitive.Title className="sr-only">{TITLE}</PopoverPrimitive.Title>
          <div className="-mx-1 min-h-0 overflow-y-auto px-1">
            <SwitchPanel homeHref={homeHref} />
          </div>
        </PopoverPrimitive.Popup>
      </PopoverPositioner>
    </PopoverPortal>
  )
}

/**
 * The same panel opened from the account menu's "Switch platform" (Owen's page notes, 7 Dec 2026). It has no
 * trigger of its own: the menu item opens it, and it hangs under the account picture (`anchor`).
 */
export function PlatformSwitcherPanel({
  open,
  onOpenChange,
  anchor,
  homeHref,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  anchor: React.RefObject<HTMLElement | null>
  homeHref: string
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <SwitcherPopup homeHref={homeHref} anchor={anchor} align="end" />
    </Popover>
  )
}
