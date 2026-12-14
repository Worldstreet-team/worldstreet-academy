"use client"
import { ArrowRightIcon, SearchIcon } from "@/components/icons"

import * as React from "react"
import Form from "next/form"
import Image from "next/image"
import { useRouter } from "next/navigation"

import type { BrowseCourse } from "@/lib/actions/student"
import { SCHOOL_BY_SLUG } from "@/lib/schools"
import { FACULTY_PUBLIC } from "@/lib/faculty"
import { programPriceLabel } from "@/lib/program-price"
import { AcademyLogo } from "@/components/shared/academy-logo"
import { cn } from "@/lib/utils"

/** Suggestions shown under the field; "See all results" follows them. */
const MAX = 5

/**
 * The same rule as `/programs?q=` (matchesQuery in app/(marketing)/programs/page.tsx):
 * every word in the title, the school's name or short label, or (while faculty
 * is public) the instructor's name. So a suggestion is always on the results page.
 */
function matches(course: BrowseCourse, words: string[]): boolean {
  const school = course.school ? SCHOOL_BY_SLUG[course.school] : null
  const haystack = [course.title, school?.name, school?.short, FACULTY_PUBLIC ? course.instructorName : null]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/**
 * "What do you want to learn?" — the hero's search. A real GET form to
 * `/programs?q=…` (works before hydration and without JS), with a combobox on
 * top: as the visitor types, up to five real programs from the landing's own
 * catalogue appear under the field, then "See all results". Arrow keys move
 * through them, Enter opens one, Escape closes the list.
 */
export function HeroSearch({ programs, className }: { programs: BrowseCourse[]; className?: string }) {
  const router = useRouter()
  const id = React.useId()
  const listId = `${id}-list`
  const [q, setQ] = React.useState("")
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(-1)

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const results = words.length ? programs.filter((c) => matches(c, words)).slice(0, MAX) : []
  const showList = open && words.length > 0
  // The options: each result, then "See all results".
  const count = results.length + 1
  const optionId = (i: number) => `${id}-opt-${i}`

  const go = (i: number) => {
    setOpen(false)
    setActive(-1)
    router.push(i < results.length ? `/programs/${results[i].slug}` : `/programs?q=${encodeURIComponent(q.trim())}`)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!words.length) return
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      setOpen(true)
      const step = e.key === "ArrowDown" ? 1 : -1
      // Cycle through the field (-1) and each option: past the last option is back in the field.
      setActive((a) => ((a + 1 + step + count + 1) % (count + 1)) - 1)
    } else if (e.key === "Enter" && showList && active >= 0) {
      e.preventDefault()
      go(active)
    } else if (e.key === "Escape") {
      setOpen(false)
      setActive(-1)
    }
  }

  return (
    <Form
      action="/programs"
      role="search"
      className={cn("relative", className)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false)
      }}
    >
      <label htmlFor={`${id}-q`} className="sr-only">
        What do you want to learn?
      </label>
      <SearchIcon aria-hidden size={20} className="pointer-events-none absolute left-5 top-7 -translate-y-1/2 text-fg-muted" />
      <input
        id={`${id}-q`}
        type="search"
        name="q"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder="What do you want to learn?"
        autoComplete="off"
        enterKeyHint="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
        className="h-14 w-full rounded-full bg-surface-hover pl-13 pr-16 text-16 text-fg outline-none transition-[background-color,box-shadow] duration-[var(--ws-duration-fast)] placeholder:text-fg-muted hover:bg-surface-strong focus-visible:bg-surface-default focus-visible:ring-2 focus-visible:ring-brand-solid/50 [&::-webkit-search-cancel-button]:appearance-none"
      />
      <button
        type="submit"
        aria-label="Search programs"
        className="absolute right-1.5 top-1.5 flex size-11 items-center justify-center rounded-full bg-fg text-canvas transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
      >
        <ArrowRightIcon size={18} aria-hidden />
      </button>

      <p className="sr-only" aria-live="polite">
        {showList ? (results.length ? `${results.length} suggestions` : "No program matches. Press Enter to search all programs.") : ""}
      </p>

      <ul
        id={listId}
        role="listbox"
        aria-label="Suggested programs"
        hidden={!showList}
        className="liquid-glass absolute inset-x-0 top-[calc(100%+0.5rem)] z-30 overflow-hidden rounded-panel p-2 shadow-overlay"
      >
        {results.map((c, i) => {
          const school = c.school ? SCHOOL_BY_SLUG[c.school] : null
          return (
            <li
              key={c.id}
              id={optionId(i)}
              role="option"
              aria-selected={active === i}
              // Keep focus in the field; the click still lands.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(i)}
              onPointerMove={() => setActive(i)}
              className={cn(
                "flex min-h-14 cursor-pointer items-center gap-3 rounded-control px-2 py-2",
                active === i && "bg-surface-strong"
              )}
            >
              <span className="relative aspect-video w-16 shrink-0 overflow-hidden rounded-md bg-surface-default">
                {c.thumbnailUrl ? (
                  <Image src={c.thumbnailUrl} alt="" fill sizes="4rem" className="object-cover" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <AcademyLogo size={16} className="text-fg-muted" />
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-14 font-medium text-fg">{c.title}</span>
                <span className="block truncate text-[12.5px] text-fg-muted">
                  {[school?.short, programPriceLabel(c)].filter(Boolean).join(" · ")}
                </span>
              </span>
            </li>
          )
        })}
        {results.length === 0 && (
          <li role="presentation" className="px-3 pb-1 pt-2 text-[13px] text-fg-muted">
            No program matches &ldquo;{q.trim()}&rdquo; yet.
          </li>
        )}
        <li
          id={optionId(results.length)}
          role="option"
          aria-selected={active === results.length}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => go(results.length)}
          onPointerMove={() => setActive(results.length)}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-3 text-14 font-medium text-fg",
            active === results.length && "bg-surface-strong"
          )}
        >
          <SearchIcon size={16} aria-hidden className="text-fg-muted" />
          <span className="min-w-0 truncate">See all results for &ldquo;{q.trim()}&rdquo;</span>
        </li>
      </ul>
    </Form>
  )
}
