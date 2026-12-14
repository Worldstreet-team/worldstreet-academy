"use client"

import * as React from "react"
import Link from "next/link"
import { useMotionOK } from "@/components/marketing/motion/bus"
import { HeroSearch } from "@/components/marketing/hero-search"
import { FeaturedStage, ProgramRail, SchoolsRail } from "@/components/marketing/hero-stage"
import { useStartSchool } from "@/components/marketing/start-school-store"
import { SchoolIcon } from "@/components/shared/school-icon"
import type { BrowseCourse } from "@/lib/actions/student"
import { HERO } from "@/lib/institution"
import { SCHOOLS, SCHOOL_BY_SLUG, type FromPrice, type School, type SchoolSlug } from "@/lib/schools"
import { START_SCHOOL_COOKIE } from "@/lib/start-gate"
import { wasPriceNote } from "@/lib/program-price"
import { cn } from "@/lib/utils"

/** Forget the landing's school (the "All" chip, or the active chip pressed again). */
function clearPick() {
  document.cookie = `${START_SCHOOL_COOKIE}=; path=/; max-age=0; samesite=lax`
  useStartSchool.setState({ picked: null })
}

/**
 * §1 HERO, rebuilt 2026-12-14 (Owen: "absolutely boring … something similar
 * to Udemy or Coursera"): a hero the visitor can use at once.
 *
 * - The claim (the one h1) and "What do you want to learn?", a search over the
 *   real catalogue with live suggestions (`hero-search.tsx`, the same match
 *   as /programs?q=).
 * - School chips, each with its real program count: choosing one changes what
 *   the hero shows (the programs beside it, the line under the chips, and the
 *   green CTA, which becomes "Explore the School of …"). The choice is the
 *   landing's school (`useStartSchool`, its cookie), so the sticky bar follows it.
 * - The programs themselves: from lg a featured program on a stage that
 *   rotates and can be scrubbed (`FeaturedStage`); below lg a swipeable rail of
 *   the catalogue's cards (`ProgramRail`). Only real programs, prices,
 *   levels, outcomes and ratings: nothing here is made up.
 * - No programs (an empty catalogue, or the fetch failed and fell back to
 *   `[]`): no chips, and the seven schools stand in for the programs.
 *
 * Phones (390): the claim, the search, the chips (a swipeable row) and the
 * green CTA on the first screen; the rail starts under them. Every target is
 * at least 44px tall. Reduced motion: no rotation, no tilt, no travel.
 */
export function HeroWall({
  programs,
  counts,
  cheapest,
  signedIn,
  registerUrl,
  cohortOpen,
}: {
  /** The published school programs, most enrolled first (the landing's own list). */
  programs: BrowseCourse[]
  counts: Record<SchoolSlug, number>
  cheapest: Record<SchoolSlug, FromPrice | null>
  signedIn: boolean
  registerUrl: string
  /** A cohort is upcoming: the secondary CTA points at its band. */
  cohortOpen: boolean
}) {
  const ok = useMotionOK()
  const picked = useStartSchool((s) => s.picked)
  const pick = useStartSchool((s) => s.pick)
  // Only schools with programs get a chip: a chip must never empty the hero.
  const chips = SCHOOLS.filter((s) => (counts[s.slug] ?? 0) > 0)
  // A school picked elsewhere (its cookie, a later visit) that has no programs here shows everything.
  const school = picked && (counts[picked] ?? 0) > 0 ? SCHOOL_BY_SLUG[picked] : null
  const shown = school ? programs.filter((c) => c.school === school.slug) : programs

  const factsFor = (s: School) => {
    const n = counts[s.slug]
    const from = cheapest[s.slug]
    return [
      n === 1 ? "1 program" : `${n} programs`,
      // Plain text (it is also announced), so the regular price is named, not struck.
      from ? `from $${from.price.toLocaleString("en-US")}${wasPriceNote(from.price, from.listPrice)}` : null,
    ]
      .filter(Boolean)
      .join(" · ")
  }

  const cta = school ? `Explore the ${school.name}` : "Explore the Academy"
  const secondary =
    "inline-flex min-h-12 w-full items-center justify-center rounded-full bg-surface-hover px-7 text-[15px] font-semibold whitespace-nowrap text-fg transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50 sm:w-auto"

  return (
    <section id="hero" aria-labelledby="hero-title" className="relative isolate overflow-hidden">
      {/* The house glow, behind the programs: atmosphere only. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -z-10 hidden lg:block lg:right-[-10%] lg:top-[-10%] lg:h-[120%] lg:w-[70%] lg:bg-[radial-gradient(50%_50%_at_50%_45%,var(--color-brand-bg-subtle),transparent_72%)]"
      />

      <div className="mx-auto grid w-full max-w-7xl gap-8 px-6 pb-12 pt-7 sm:gap-10 sm:pt-12 lg:min-h-[calc(100svh-4.75rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.02fr)] lg:content-center lg:items-start lg:gap-14 lg:py-14 xl:gap-20">
        {/* ── The copy column ── */}
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-brand-text max-sm:hidden">{HERO.eyebrow}</p>
          <h1
            id="hero-title"
            // Phones scale the claim with the screen so its two lines stay two lines from 320px up.
            className="font-display text-[length:min(9.6vw,2.75rem)] font-semibold leading-[1.04] tracking-[-0.03em] text-fg sm:mt-4 sm:text-[clamp(2.75rem,6vw,4rem)] lg:text-[clamp(2.75rem,4.4vw,4.25rem)]"
          >
            <span className="block">{HERO.titleLines[0]}</span>
            <span className="block text-brand-text">{HERO.titleLines[1]}</span>
          </h1>
          <p className="mt-4 max-w-xl text-[15px] leading-[1.6] text-fg-muted sm:mt-5 md:text-16">{HERO.positioning}</p>

          <HeroSearch programs={programs} className="mt-6 max-w-xl sm:mt-8" />

          {chips.length > 0 && (
            <div className="mt-5 sm:mt-6">
              <p id="hero-pick" className="sr-only">
                Browse by school
              </p>
              {/* A choice list, not tabs: one row that swipes on phones, wrapping from lg. */}
              <div
                role="group"
                aria-labelledby="hero-pick"
                className="-mx-6 flex snap-x gap-2 overflow-x-auto scroll-px-6 px-6 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden"
              >
                <Chip on={!school} onClick={clearPick}>
                  All schools
                </Chip>
                {chips.map((s) => (
                  <Chip key={s.slug} on={school?.slug === s.slug} onClick={() => (school?.slug === s.slug ? clearPick() : pick(s.slug))}>
                    <SchoolIcon name={s.icon} size={16} aria-hidden className="shrink-0" />
                    {s.short}
                    <span className="tabular-nums text-fg-muted">{counts[s.slug]}</span>
                  </Chip>
                ))}
              </div>

              {/* What the choice means, in one place that never changes height:
                  every variant is stacked in the cell, only the chosen one shows. */}
              <div className="mt-4 grid max-w-xl">
                {[null, ...chips].map((s) => {
                  const on = (s?.slug ?? null) === (school?.slug ?? null)
                  return (
                    <p
                      key={s?.slug ?? "all"}
                      aria-hidden={!on || undefined}
                      className={cn(
                        "text-14 leading-[1.55] text-fg-muted [grid-area:1/1] transition-opacity duration-[var(--ws-duration-standard)]",
                        on ? "visible opacity-100" : "invisible opacity-0"
                      )}
                    >
                      {s ? (
                        <>
                          <span className="font-medium text-fg">{s.tagline ?? s.blurb}</span> <span className="tabular-nums">{factsFor(s)}</span>
                        </>
                      ) : (
                        HERO.beats
                      )}
                    </p>
                  )
                })}
              </div>
              <p className="sr-only" aria-live="polite">
                {school ? `${school.name}. ${factsFor(school)}. Showing its programs.` : ""}
              </p>
            </div>
          )}

          {/* `id="hero-cta"`: the sticky school bar takes over once this row has scrolled away. */}
          <div id="hero-cta" className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <Link
              href={school ? `/schools/${school.slug}` : "/schools"}
              className="inline-flex min-h-14 w-full items-center justify-center rounded-full bg-brand-solid px-6 py-2.5 text-center text-[15px] font-semibold leading-[1.2] text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-12 sm:w-auto sm:px-8"
            >
              {cta}
            </Link>
            {cohortOpen ? (
              <Link href="/#cohort" className={secondary}>
                Join the upcoming cohort
              </Link>
            ) : signedIn ? (
              <Link href="/dashboard" className={secondary}>
                Start learning
              </Link>
            ) : (
              <a href={registerUrl} className={secondary}>
                Start learning
              </a>
            )}
          </div>
        </div>

        {/* ── The programs ── keyed by the school, so a new choice starts at its first program. */}
        <div className="min-w-0">
          {programs.length === 0 ? (
            <SchoolsRail />
          ) : (
            <React.Fragment key={school?.slug ?? "all"}>
              <div className="hidden lg:block">
                <FeaturedStage programs={shown} ok={ok} />
              </div>
              <ProgramRail
                programs={shown}
                signedIn={signedIn}
                allHref={school ? `/schools/${school.slug}` : "/programs"}
                allLabel={school ? `All of ${school.short}` : "All programs"}
              />
            </React.Fragment>
          )}
        </div>
      </div>
    </section>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 shrink-0 snap-start items-center gap-2 whitespace-nowrap rounded-full px-4 text-[13.5px] font-medium transition-colors duration-[var(--ws-duration-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50",
        // Chosen = the brand tint (state), never the solid: the solid stays on the one CTA.
        on ? "bg-brand-bg-subtle text-brand-text" : "bg-surface-hover text-fg hover:bg-surface-strong"
      )}
    >
      {children}
    </button>
  )
}
