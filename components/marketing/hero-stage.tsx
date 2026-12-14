"use client"
import { ArrowRightIcon, CalendarClockIcon, CheckIcon, PauseIcon, PlayIcon, StarIcon } from "@/components/icons"

import * as React from "react"
import Link from "next/link"
import Image from "next/image"
import { motion, useMotionValue, useSpring, useTransform } from "motion/react"

import type { BrowseCourse } from "@/lib/actions/student"
import { SCHOOLS, SCHOOL_BY_SLUG } from "@/lib/schools"
import { SCHOOL_COVERS } from "@/lib/school-art"
import { programPriceLabel } from "@/lib/program-price"
import { levelChipStyle } from "@/components/shared/level-badge"
import { PackageDiscount } from "@/components/programs/package-offer"
import { AcademyLogo } from "@/components/shared/academy-logo"
import { MarketingCourseCard, dropDateLabel, isFutureDrop } from "@/components/marketing/course-card"
import { SLIDE_MS, useOnScreen, useSlideClock, useTabVisible } from "@/components/marketing/hero-controls"
import { cn } from "@/lib/utils"

/** Programs the desktop stage cycles through (and lists under it). */
const STAGE_MAX = 5

/** Crossfade between two featured programs. Opacity, and a short rise for the words only. */
const FADE =
  "[grid-area:1/1] transition-[opacity,translate,visibility] duration-[var(--ws-duration-slow)] ease-[var(--ws-ease-standard)] motion-reduce:translate-y-0"

/**
 * The desktop stage (lg+): one featured program, large, from the real
 * catalogue, with the next few listed under it. It moves on every six seconds;
 * the list under it is the scrubber (hover, click or focus one to bring it up,
 * its line fills while it is on). Every program is stacked in one grid cell and
 * only the current one is visible, so the stage is as tall as its tallest
 * program and nothing around it moves when it changes. The art tilts a little
 * toward a mouse pointer.
 *
 * The rotation holds while a mouse is over the stage, while keyboard focus is
 * in it, while it is off screen or the tab is hidden, and for good once the
 * visitor presses pause (WCAG 2.2.2). Reduced motion: no rotation, no tilt.
 * Below lg the stage is not displayed (`ProgramRail` takes its place), so its
 * clock never runs there.
 */
export function FeaturedStage({ programs, ok }: { programs: BrowseCourse[]; ok: boolean }) {
  const list = programs.slice(0, STAGE_MAX)
  const [active, setActive] = React.useState(0)
  const [paused, setPaused] = React.useState(false)
  const [pointerHold, setPointerHold] = React.useState(false)
  const [focusHold, setFocusHold] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  const onScreen = useOnScreen(ref)
  const tabVisible = useTabVisible()
  const current = Math.min(active, list.length - 1)
  const rotates = ok && list.length > 1
  const running = rotates && !paused && !pointerHold && !focusHold && onScreen && tabVisible
  useSlideClock(current, running, () => setActive((current + 1) % list.length))

  // Pointer depth: the art leans toward the pointer (±5°) and its picture shifts against it.
  const px = useMotionValue(0)
  const py = useMotionValue(0)
  const sx = useSpring(px, { stiffness: 140, damping: 18, mass: 0.6 })
  const sy = useSpring(py, { stiffness: 140, damping: 18, mass: 0.6 })
  const rotateY = useTransform(sx, [-0.5, 0.5], [-5, 5])
  const rotateX = useTransform(sy, [-0.5, 0.5], [4, -4])
  const shiftX = useTransform(sx, [-0.5, 0.5], [10, -10])
  const shiftY = useTransform(sy, [-0.5, 0.5], [8, -8])

  if (list.length === 0) return null
  const course = list[current]

  return (
    <div
      ref={ref}
      className="relative"
      onPointerEnter={(e) => e.pointerType === "mouse" && setPointerHold(true)}
      onPointerLeave={() => {
        setPointerHold(false)
        px.set(0)
        py.set(0)
      }}
      onFocus={(e) => setFocusHold(e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusHold(false)
      }}
    >
      <h2 className="sr-only">Featured programs</h2>
      <motion.div
        style={ok ? { rotateX, rotateY, transformPerspective: 1400 } : undefined}
        onPointerMove={(e) => {
          if (!ok || e.pointerType !== "mouse") return
          const r = e.currentTarget.getBoundingClientRect()
          px.set((e.clientX - r.left) / r.width - 0.5)
          py.set((e.clientY - r.top) / r.height - 0.5)
        }}
      >
        <Link
          href={`/programs/${course.slug}`}
          className="group block rounded-[28px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50 focus-visible:ring-offset-4 focus-visible:ring-offset-canvas"
        >
          {/* The art: every program's picture stacked, the current one shown. */}
          <div className="relative aspect-[16/10] overflow-hidden rounded-[28px] bg-surface-default shadow-raised">
            <motion.div className="absolute -inset-3" style={ok ? { x: shiftX, y: shiftY } : undefined}>
              {list.map((c, i) => (
                <div
                  key={c.id}
                  aria-hidden
                  className={cn(
                    "absolute inset-0 transition-opacity duration-[var(--ws-duration-considered)] ease-[var(--ws-ease-standard)]",
                    i === current ? "opacity-100" : "opacity-0"
                  )}
                >
                  {c.thumbnailUrl ? (
                    <Image
                      src={c.thumbnailUrl}
                      alt=""
                      fill
                      // Lazy on purpose: on a desktop the stage is in view, so all of them load at once and are
                      // cached before their turn; below lg the stage is display:none and a lazy image there never loads.
                      sizes="(min-width: 1280px) 40rem, 50vw"
                      className="object-cover transition-transform duration-[var(--ws-duration-considered)] ease-[var(--ws-ease-standard)] group-hover:scale-[1.03] motion-reduce:transition-none"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center bg-surface-hover">
                      <AcademyLogo size={48} className="text-fg-muted" />
                    </div>
                  )}
                </div>
              ))}
            </motion.div>
          </div>

          {/* The words: every program stacked in one cell, the current one shown. */}
          {/* min-h: room for a two-line title and three outcomes, so a school with shorter programs never moves the scrubber. */}
          <div className="mt-6 grid min-h-[14.5rem]">
            {list.map((c, i) => (
              <StageWords key={c.id} course={c} on={i === current} />
            ))}
          </div>
        </Link>
      </motion.div>

      {/* The scrubber: the stage's programs, the current one's line filling.
          With one program there is nothing to choose, but it keeps its room (invisible), so the hero never jumps. */}
      <div className={cn("mt-6 flex items-start gap-3", list.length < 2 && "invisible")}>
        <ul aria-label="Choose the featured program" className="grid flex-1 gap-3" style={{ gridTemplateColumns: `repeat(${list.length}, minmax(0, 1fr))` }}>
          {list.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                aria-pressed={i === current}
                aria-label={`Feature ${c.title}`}
                onClick={() => setActive(i)}
                onPointerEnter={(e) => e.pointerType === "mouse" && setActive(i)}
                className={cn(
                  "group/tab block w-full rounded-control pt-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50",
                  i === current ? "text-fg" : "text-fg-muted hover:text-fg"
                )}
              >
                <Progress on={i === current} running={running} ok={ok} />
                <span className="mt-2.5 line-clamp-2 min-h-[2.7em] text-[12.5px] font-medium leading-[1.35]">{c.title}</span>
              </button>
            </li>
          ))}
        </ul>
        {rotates && (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={paused ? "Play the featured programs" : "Pause the featured programs"}
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-fg-muted transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-hover hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50"
          >
            {paused ? <PlayIcon size={16} aria-hidden /> : <PauseIcon size={16} aria-hidden />}
          </button>
        )}
      </div>
    </div>
  )
}

/** One program's words on the stage. Hidden ones are `invisible`, so only the current one is read or announced. */
function StageWords({ course: c, on }: { course: BrowseCourse; on: boolean }) {
  const school = c.school ? SCHOOL_BY_SLUG[c.school] : null
  const drop = isFutureDrop(c)
  return (
    <div aria-hidden={!on || undefined} className={cn(FADE, on ? "visible opacity-100" : "invisible translate-y-2 opacity-0")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-fg-muted">
        {school && <span className="font-medium text-fg">{school.short}</span>}
        <span className="rounded-sm px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em]" style={levelChipStyle(c.level)}>
          {c.level}
        </span>
        {drop && c.availableAt && (
          <span className="inline-flex items-center gap-1.5">
            <CalendarClockIcon size={13} aria-hidden />
            Starts {dropDateLabel(c.availableAt)}
          </span>
        )}
        {c.rating !== null && (
          <span className="inline-flex items-center gap-1 tabular-nums">
            <StarIcon size={12} fill="currentColor" className="text-orange-500" />
            {c.rating}
          </span>
        )}
      </div>
      <h3 className="mt-3 line-clamp-2 font-display text-[clamp(1.5rem,2.1vw,1.875rem)] font-semibold leading-[1.15] tracking-[-0.015em] text-fg">
        {c.title}
      </h3>
      {c.outcomes.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {c.outcomes.map((line, i) => (
            <li key={i} className="flex gap-2 text-14 leading-[1.45] text-fg-muted">
              <CheckIcon size={16} aria-hidden className="mt-0.5 shrink-0 text-brand-text" />
              <span className="line-clamp-1">{line}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 line-clamp-2 text-14 leading-[1.55] text-fg-muted">{c.shortDescription ?? c.description}</p>
      )}
      <div className="mt-4 flex items-center justify-between gap-4">
        <span className="inline-flex items-baseline gap-1.5 text-16 font-semibold tabular-nums text-fg">
          {programPriceLabel(c)}
          <PackageDiscount pkg={{ price: c.price ?? 0, listPrice: c.listPrice }} chipClassName="hidden" className="text-[13px] font-normal" />
        </span>
        <span className="inline-flex items-center gap-1.5 text-14 font-semibold text-fg">
          View program
          <ArrowRightIcon size={16} aria-hidden className="transition-transform duration-[var(--ws-duration-fast)] group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </span>
      </div>
    </div>
  )
}

/**
 * The scrubber's line. The current program's fills over its six seconds and
 * holds where it is whenever the rotation holds (WAAPI, a real CSS easing:
 * a token name here threw and took the landing down on 8 Dec 2026).
 */
function Progress({ on, running, ok }: { on: boolean; running: boolean; ok: boolean }) {
  const fill = React.useRef<HTMLSpanElement>(null)
  const anim = React.useRef<Animation | null>(null)

  React.useEffect(() => {
    const el = fill.current
    anim.current?.cancel()
    anim.current = null
    if (!el || !on || !ok) return
    anim.current = el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: SLIDE_MS, easing: "linear", fill: "forwards" })
    anim.current.pause()
    return () => {
      anim.current?.cancel()
      anim.current = null
    }
  }, [on, ok])

  React.useEffect(() => {
    const a = anim.current
    if (!a) return
    if (running) a.play()
    else a.pause()
  }, [running, on, ok])

  return (
    <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-surface-strong">
      <span
        ref={fill}
        // Without motion the current program's line is simply full.
        className={cn("block h-full origin-left rounded-full bg-brand-solid", on ? (ok ? "scale-x-0" : "scale-x-100") : "scale-x-0")}
      />
    </span>
  )
}

/** A phone/tablet rail: full bleed to the screen's edges, one swipe per card, snapping. */
const RAIL =
  "-mx-6 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-6 px-6 pb-2 [-ms-overflow-style:none] [scrollbar-width:none] sm:gap-4 [&::-webkit-scrollbar]:hidden"
const RAIL_ITEM = "w-[78%] max-w-[20rem] shrink-0 snap-start sm:w-[44%]"

/**
 * Below lg the stage is a swipeable rail of the same real programs, as the
 * catalogue's own cards. No autoplay on a phone: the thumb drives it.
 * It ends on a link to everything (`allHref`).
 */
export function ProgramRail({
  programs,
  signedIn,
  allHref,
  allLabel,
}: {
  programs: BrowseCourse[]
  signedIn: boolean
  allHref: string
  allLabel: string
}) {
  if (programs.length === 0) return null
  return (
    <section aria-label="Programs" className="lg:hidden">
      <ul className={RAIL}>
        {programs.slice(0, 10).map((c) => (
          <li key={c.id} className={RAIL_ITEM}>
            <MarketingCourseCard course={c} signedIn={signedIn} />
          </li>
        ))}
        <li className="flex w-40 shrink-0 snap-start">
          <Link
            href={allHref}
            className="flex w-full flex-col items-center justify-center gap-3 rounded-[20px] bg-surface-hover px-4 text-center text-14 font-semibold text-fg transition-colors duration-[var(--ws-duration-fast)] hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50"
          >
            <span className="flex size-11 items-center justify-center rounded-full bg-canvas">
              <ArrowRightIcon size={18} aria-hidden />
            </span>
            {allLabel}
          </Link>
        </li>
      </ul>
    </section>
  )
}

/**
 * When the catalogue is empty or could not be loaded, the hero still has
 * somewhere to go: the seven schools, from code, with their cover art. A rail
 * at every width.
 */
export function SchoolsRail() {
  return (
    <section aria-label="Our schools">
      {/* Desktop: the first four, two by two, so the fallback fits beside the copy; phones swipe through all seven. */}
      <ul className={cn(RAIL, "lg:mx-0 lg:grid lg:grid-cols-2 lg:overflow-visible lg:px-0 lg:[&>li:nth-child(n+5)]:hidden")}>
        {SCHOOLS.map((s) => {
          const cover = SCHOOL_COVERS[s.slug]
          return (
            <li key={s.slug} className={cn(RAIL_ITEM, "lg:w-auto lg:max-w-none")}>
              <Link
                href={`/schools/${s.slug}`}
                className="group block rounded-[20px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/50"
              >
                <span className="relative block aspect-video overflow-hidden rounded-[20px] bg-surface-hover">
                  {cover && (
                    <Image
                      src={cover}
                      alt=""
                      fill
                      sizes="(min-width: 1024px) 20rem, 78vw"
                      className="object-cover transition-transform duration-[var(--ws-duration-considered)] group-hover:scale-[1.03] motion-reduce:transition-none"
                    />
                  )}
                </span>
                <span className="mt-2.5 block text-14 font-semibold text-fg">{s.name}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
