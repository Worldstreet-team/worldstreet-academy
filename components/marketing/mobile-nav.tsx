"use client"
import { MenuIcon } from "@/components/icons"

import { useRef, useState } from "react"
import Link from "next/link"


import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { ThemeToggle } from "@/components/theme-toggle"
import { NavSearch } from "@/components/marketing/nav-search"
import { SchoolRow, type SchoolCounts } from "@/components/marketing/schools-menu"
import { SCHOOLS } from "@/lib/schools"
import { cn } from "@/lib/utils"

export type MarketingNavLink = {
  href: string
  label: string
  /** Rendered as a plain <a> — cross-domain Clerk URLs aren't app routes. */
  external?: boolean
  /** A world that isn't open yet: its Coming soon page, with a "Coming soon" chip. */
  soon?: boolean
}

/** The small chip after a closed world's name — in the sheet and the bar. */
export function SoonChip({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "ml-2 inline-flex shrink-0 items-center rounded-full border border-line-subtle px-2 py-0.5 text-[11px] font-semibold leading-none text-fg-muted",
        className
      )}
    >
      Coming soon
    </span>
  )
}

const linkClass =
  "flex min-h-11 items-center rounded-[12px] px-3 text-14 font-medium text-fg transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover"

const actionClass =
  "inline-flex h-11 flex-1 items-center justify-center rounded-full px-4 text-14 font-semibold text-fg ring-1 ring-inset ring-line-subtle transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover"

function NavAnchor({ link, className, onClick }: { link: MarketingNavLink; className: string; onClick: () => void }) {
  return link.external ? (
    <a href={link.href} onClick={onClick} className={className}>
      {link.label}
    </a>
  ) : (
    <Link href={link.href} onClick={onClick} className={className}>
      {link.label}
      {link.soon && <SoonChip />}
    </Link>
  )
}

/**
 * The narrow-screen counterpart to the marketplace header. Below lg the bar
 * keeps only the lockup, (md+) Explore and search, and the gold CTA; this
 * sheet holds everything else: the search, the seven schools and the page
 * links scroll; the theme switch sits in the header and the account actions
 * (guests) stay pinned at the foot, so Sign in never needs a scroll.
 */
export function MarketingMobileNav({
  links,
  actions,
  actionsNote,
  counts,
  className,
}: {
  links: MarketingNavLink[]
  /** Pinned under the scroll area — Sign in / Create an account for guests. */
  actions: MarketingNavLink[]
  /** One line above the actions: whose account they use (2026-11-11). */
  actionsNote?: string
  counts: SchoolCounts
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const popupRef = useRef<HTMLDivElement>(null)
  const close = () => setOpen(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          // -mr-1.5: the glyph, not the hit area, lines up with the gutter.
          "ws-touch-target -mr-1.5 flex size-10 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-strong hover:text-fg",
          className
        )}
      >
        <MenuIcon size={20} aria-hidden />
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          ref={popupRef}
          side="bottom"
          // A tap opens onto the sheet itself, not the search field — focusing
          // the field would throw up the phone keyboard over the menu.
          // Keyboard users still land on the first control.
          initialFocus={(type) => (type === "keyboard" ? true : popupRef.current)}
          className="gap-0 rounded-t-[20px] bg-surface-elevated p-0 outline-none"
        >
          {/* py-2.5 + the 32px toggle centres it on the sheet's close button
              (top-3, 28px). */}
          <SheetHeader className="flex-row items-center justify-between py-2.5 pl-5 pr-12">
            <SheetTitle className="text-16">Menu</SheetTitle>
            <ThemeToggle className="border-transparent text-fg-muted hover:bg-surface-hover hover:text-fg" />
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
            <div className="px-2 pb-2 pt-1">
              <NavSearch
                inputClassName="h-11 dark:bg-surface-default dark:hover:bg-surface-default dark:focus-visible:bg-surface-default"
                onSubmit={close}
              />
            </div>

            <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-fg-muted">
              Schools
            </p>
            <ul>
              {SCHOOLS.map((school) => (
                <li key={school.slug}>
                  <SchoolRow school={school} count={counts ? counts[school.slug] : null} onNavigate={close} compact />
                </li>
              ))}
            </ul>

            <nav aria-label="Site" className="mt-2 border-t border-line-subtle pt-2">
              {links.map((link) => (
                <NavAnchor key={link.href} link={link} className={linkClass} onClick={close} />
              ))}
            </nav>
          </div>

          {actions.length > 0 && (
            <div className="border-t border-line-subtle px-5 py-3">
              {actionsNote && <p className="pb-3 text-[12.5px] leading-[1.375] text-fg-muted">{actionsNote}</p>}
              <div className="flex gap-2">
                {actions.map((link) => (
                  <NavAnchor key={link.href} link={link} className={actionClass} onClick={close} />
                ))}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}
