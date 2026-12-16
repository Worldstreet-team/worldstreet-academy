import { ArrowRightIcon } from "@/components/icons"
import Link from "next/link"
import { cohortDateLabel, cohortDateShort } from "@/lib/cohort"
import type { CohortView } from "@/lib/cohort-rules"
import { PACKAGE_LABEL } from "@/lib/entitlements"
import { cn } from "@/lib/utils"
import { CardShell, Eyebrow } from "@/components/ui/system"
import { CohortCountdown, WhileCohortUpcoming } from "@/components/shared/cohort-countdown"
import { Countdown } from "@/components/shared/countdown"
import { GOLD_CTA } from "@/components/schools/cta"

type Props = (
  | { variant: "bar" }
  | {
      variant: "band"
      /** The cohort in session now (`getCohortCalendar().ongoing`): its own card beside the upcoming one. */
      ongoing?: CohortView | null
      className?: string
    }
  | {
      variant: "strip"
      /** One line under the headline: what to do on this page to join. */
      note?: string
      className?: string
    }
) & { cohort: CohortView | null }

/**
 * Institutional blueprint §18: the band names its cohort ("Cohort 001 —
 * Starts Monday 19 October") and offers Explore Programs / Join Cohort.
 * "Live cohort begins on the 19th" — the owner's countdown and call to action
 * (meeting 2026-10-03: join the upcoming cohort, choose your school, choose
 * your program, pay now to join). The cohort comes from
 * `getCohortCalendar().next` (lib/cohort-calendar.ts); every variant renders nothing once the cohort has begun —
 * on the server, and in the browser for a page cached from before it.
 *
 *   bar    one line above the navbar on every marketing page, the whole bar a
 *          link to /schools; its copy shortens on small screens so it stays
 *          one line at 360px
 *   band   the landing's section right after the hero (2026-12-15, Academy
 *          team): a card for the ongoing cohort (time left, "Join Ongoing
 *          Cohort") and one for the upcoming cohort (time until it starts,
 *          "Join Upcoming Cohort"); either shows without the other
 *   strip  a compact card for the schools and program pages, beside the
 *          choice it asks for (the school list, a school's programs, the
 *          packages); no action of its own, since the choice is right there
 *
 * The owner asked for "a red button"; the primary action stays the system's
 * gold, and red appears only as the static live dot (the danger token).
 */
export function CohortBanner(props: Props) {
  const { cohort } = props
  if (props.variant === "band") {
    return <CohortBand ongoing={props.ongoing ?? null} upcoming={cohort} className={props.className} />
  }
  if (!cohort) return null
  return (
    <WhileCohortUpcoming startsAt={cohort.startsAt}>
      {props.variant === "bar" ? (
        <CohortBar cohort={cohort} />
      ) : (
        <CohortStrip cohort={cohort} note={props.note} className={props.className} />
      )}
    </WhileCohortUpcoming>
  )
}

/** The "live" signal: a small static red dot (no pulse — no ambient loops). */
function LiveDot({ className }: { className?: string }) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-ws-danger", className)} />
}

function LiveEyebrow() {
  return (
    <Eyebrow className="inline-flex items-center gap-2 text-ws-primary">
      <LiveDot />
      Live cohort
    </Eyebrow>
  )
}

function CohortBar({ cohort }: { cohort: CohortView }) {
  return (
    <Link
      href="/schools"
      className="group block border-b border-ws-hairline bg-ws-surface transition-colors duration-[var(--ws-motion-fast)] hover:bg-ws-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ws-brand/40"
    >
      {/* One line at 360px: below md the date shortens, below sm the action
          does too and the second separator drops. The countdown reserves its
          width before it mounts, so the centred line never jumps when the
          time appears. */}
      <span className="mx-auto flex h-9 max-w-7xl items-center justify-center gap-2 overflow-hidden whitespace-nowrap px-4 text-[12px] sm:gap-3 sm:px-6 sm:text-[13px]">
        <span className="flex items-center gap-2 font-semibold text-ws-primary">
          <LiveDot />
          <span className="md:hidden">
            {cohort.name} starts {cohortDateShort(cohort.startsAt)}
          </span>
          <span className="hidden md:inline">
            {cohort.name} starts {cohortDateLabel(cohort.startsAt)}
          </span>
        </span>
        <CohortCountdown startsAt={cohort.startsAt} variant="compact" prefix="· " className="inline-block min-w-[8.9em] text-ws-muted" />
        <span aria-hidden className="hidden text-ws-subtle sm:inline">
          ·
        </span>
        <span className="inline-flex items-center gap-1 font-semibold text-ws-primary">
          <span className="sm:hidden">Join</span>
          <span className="hidden sm:inline">Choose your school</span>
          <ArrowRightIcon
            size={13}
            aria-hidden
            className="transition-transform duration-[var(--ws-motion-fast)] ease-[var(--ws-ease)] group-hover:translate-x-0.5 motion-reduce:transition-none"
          />
        </span>
      </span>
    </Link>
  )
}

function CohortBand({
  ongoing,
  upcoming,
  className,
}: {
  ongoing: CohortView | null
  upcoming: CohortView | null
  className?: string
}) {
  if (!ongoing && !upcoming) return null
  const pair = ongoing !== null && upcoming !== null
  return (
    <section
      id="cohort"
      aria-label="Cohorts"
      className={cn("mx-auto grid max-w-7xl scroll-mt-24 gap-4 px-6", pair && "lg:grid-cols-2", className)}
    >
      {ongoing &&
        (ongoing.endsAt ? (
          <WhileCohortUpcoming startsAt={ongoing.endsAt}>
            <CohortCard cohort={ongoing} state="ongoing" primary wide={!pair} />
          </WhileCohortUpcoming>
        ) : (
          <CohortCard cohort={ongoing} state="ongoing" primary wide={!pair} />
        ))}
      {upcoming && (
        <WhileCohortUpcoming startsAt={upcoming.startsAt}>
          <CohortCard cohort={upcoming} state="upcoming" primary={!ongoing} wide={!pair} />
        </WhileCohortUpcoming>
      )}
    </section>
  )
}

/** One cohort: its name, the date that matters, the time left to it and its join action. */
function CohortCard({
  cohort,
  state,
  primary,
  wide,
}: {
  cohort: CohortView
  state: "ongoing" | "upcoming"
  /** Gold is the one primary action: the ongoing cohort's, else the upcoming one's. */
  primary: boolean
  /** Alone in the section: text and countdown side by side from lg. */
  wide: boolean
}) {
  const ongoing = state === "ongoing"
  // An ongoing cohort counts down to its end, once an admin has entered one.
  const target = ongoing ? cohort.endsAt : cohort.startsAt
  return (
    <CardShell
      className={cn(
        "gap-6 p-6 sm:p-8",
        wide && "md:p-10 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-12"
      )}
    >
      <div>
        <Eyebrow className="inline-flex items-center gap-2 text-ws-primary">
          {ongoing && <LiveDot />}
          {ongoing ? "Ongoing cohort" : "Upcoming cohort"}
        </Eyebrow>
        <h2 className="mt-4 text-balance font-display text-[clamp(1.5rem,2.6vw,2.125rem)] font-semibold leading-[1.1] tracking-[-0.02em] text-ws-primary">
          {cohort.name}
        </h2>
        <p className="mt-3 text-pretty text-[16px] leading-relaxed text-ws-muted">
          {ongoing
            ? cohort.endsAt
              ? `In session now. Ends ${cohortDateLabel(cohort.endsAt)}.`
              : `In session since ${cohortDateLabel(cohort.startsAt)}.`
            : `Starts ${cohortDateLabel(cohort.startsAt)}.`}{" "}
          Choose {PACKAGE_LABEL.basic}, {PACKAGE_LABEL.standard} or {PACKAGE_LABEL.executive}.
        </p>
        <Link
          href="/schools"
          className={cn(
            "mt-6 w-full sm:w-auto",
            primary
              ? GOLD_CTA
              : "inline-flex h-12 items-center justify-center rounded-full border border-ws-hairline px-7 text-[15px] font-semibold text-ws-primary transition-colors duration-[var(--ws-motion-fast)] hover:border-ws-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ws-brand/40"
          )}
        >
          {ongoing ? "Join Ongoing Cohort" : "Join Upcoming Cohort"}
        </Link>
      </div>
      {/* The min sizes hold the tiles' room before they mount, so the text never re-wraps. */}
      {target && (
        <Countdown
          target={target}
          variant="blocks"
          label={ongoing ? "Time until the cohort ends" : "Time until the cohort begins"}
          className="mt-auto flex min-h-[78px] w-full gap-2 sm:min-h-[94px] sm:gap-3"
          blockClassName="min-w-0 flex-1 bg-ws-chip px-2 py-3 sm:py-4 [&>span:first-child]:text-[28px] sm:[&>span:first-child]:text-[34px] [&>span:last-child]:mt-1 [&>span:last-child]:text-[10px]"
        />
      )}
    </CardShell>
  )
}

function CohortStrip({ cohort, note, className }: { cohort: CohortView; note?: string; className?: string }) {
  return (
    <CardShell
      className={cn(
        "gap-5 p-5 sm:p-6 md:flex-row md:items-center md:justify-between md:gap-8",
        className
      )}
    >
      <div className="min-w-0">
        <LiveEyebrow />
        <p className="mt-2 text-balance font-display text-[19px] font-semibold leading-snug tracking-[-0.01em] text-ws-primary sm:text-[21px]">
          {`${cohort.name} — Starts ${cohortDateLabel(cohort.startsAt)}`}
        </p>
        {note && <p className="mt-1.5 text-pretty text-[14.5px] leading-relaxed text-ws-muted">{note}</p>}
      </div>
      {/* min sizes: the tiles' room, held before they mount. */}
      <CohortCountdown startsAt={cohort.startsAt} variant="blocks" className="flex min-h-12 min-w-[15.5rem] shrink-0" />
    </CardShell>
  )
}
