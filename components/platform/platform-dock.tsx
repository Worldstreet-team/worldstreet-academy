"use client"
import { ArrowLeftIcon, Glyph, Icon, Settings01Icon } from "@/components/icons"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"

import { Popover, PopoverPortal, PopoverPositioner, PopoverTrigger } from "@/components/ui/popover"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useUser } from "@/components/providers/user-provider"
import {
  VIVID_CHAT_URL,
  WORLDSTREET_PLATFORMS,
  readRecentPlatforms,
  recordRecentPlatform,
  type WorldStreetPlatform,
} from "@/lib/worldstreet-platforms"
import { cn } from "@/lib/utils"
import { WS_PLATFORM_LOGOS } from "@/ws/platform-switcher-logos"

/*
 * The phone dock: the taskbar's centre button opens it above the bar (Owen's picture, 2026-12-01). It is the one
 * switcher surface the shared kit (ws/nav) doesn't have: the kit's panels open under their anchor, which at the
 * bottom of a phone screen would be off screen. Everything else in the Academy uses ws/nav.
 */

const TITLE = "Switch platform"
const VIVID_QUESTION = "Which course fits me?"

/** Each platform's own logo, the set every WorldStreet switcher shows (Owen, 4 Dec 2026). The shared set says xtream. */
const logoOf = (p: WorldStreetPlatform): string | undefined => WS_PLATFORM_LOGOS[p.id === "xtreme" ? "xtream" : p.id]

/** `--i` staggers the entrance in globals.css ("Platform switcher motion"). */
const stagger = (i: number) => ({ "--i": i }) as React.CSSProperties

/**
 * The phone dock's tile (Owen's picture, 2026-12-01): the circle filled with the
 * platform's colour, its glyph in white, a white rim lifting it off the card.
 */
function Tile({ platform: p, i }: { platform: WorldStreetPlatform; i: number }) {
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

/** Two rows of four in the dock, whether or not there's a "Jump back in" row. */
const DOCK_FIRST = 4

/**
 * The dock's body (Owen's picture, 2026-12-01): Vivid first, "Jump back in" (this device's recent platforms),
 * the other platforms, then a way back to the hub and "All platforms". The hub has its own button, so it isn't
 * a tile here. Mounts on open.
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
              <Tile key={p.id} platform={p} i={2 + n} />
            ))}
          </ul>
          <hr className="mx-1 mt-3 border-border/80" />
        </>
      )}

      <Section label={recent.length ? undefined : "Platforms on WorldStreet"} i={base}>
        {shown.map((p, n) => (
          <Tile key={p.id} platform={p} i={n < first ? base + n : n - first} />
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

/** The phone dock's trigger is the taskbar's centre button (components/platform/bottom-nav.tsx). */
export function PlatformDock({ trigger }: { trigger: React.ReactElement }) {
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
