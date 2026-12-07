import { ArrowRightIcon } from "@/components/icons"
import Link from "next/link"
import Image from "next/image"

import type { BrowseCourse } from "@/lib/actions/student"
import { courseAvailability } from "@/lib/types/course"
import { levelChipStyle } from "@/components/shared/level-badge"
import { SCHOOL_BY_SLUG } from "@/lib/schools"
import { SchoolIcon } from "@/components/shared/school-icon"
import { programPriceLabel } from "@/lib/program-price"
import { PackageDiscount } from "@/components/programs/package-offer"

/**
 * One program on a school page (spec §5): title, blurb, level, price and the
 * [VIEW PROGRAM] affordance. The whole row is the link: to the program page,
 * or to `href` (the school picker's "Choose program").
 *
 * The card matches `SchoolCard`: 20px corners, separated by fill in dark,
 * hover lightens one surface step, and the affordance is ink-on-hover, never
 * gold — a list of rows would otherwise put gold on every one of them.
 */
export function ProgramRow({ course, href }: { course: BrowseCourse; href?: string }) {
  const comingSoon =
    courseAvailability({ status: "published", availableAt: course.availableAt }) === "coming_soon"

  return (
    <li>
      <Link
        href={href ?? `/programs/${course.slug}`}
        className="group grid h-full gap-5 rounded-[20px] border border-line-subtle bg-surface-elevated p-5 transition-colors duration-[var(--ws-duration-standard)] hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/40 dark:border-transparent sm:grid-cols-[9rem_1fr] sm:p-6"
      >
        <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md bg-surface-default sm:aspect-[4/3]">
          {course.thumbnailUrl ? (
            <Image
              src={course.thumbnailUrl}
              alt=""
              fill
              sizes="(max-width: 640px) 100vw, 9rem"
              className="object-cover"
            />
          ) : (
            // No art yet: the school's icon in a gold wash, never an empty box.
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-bg-subtle text-brand-text">
              <SchoolIcon
                name={course.school ? SCHOOL_BY_SLUG[course.school].icon : "graduation-cap"}
                size={20}
              />
            </span>
          )}
        </div>
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-full px-2 py-0.5 text-[11px] font-medium capitalize"
              style={levelChipStyle(course.level)}
            >
              {course.level}
            </span>
            {comingSoon && (
              <span className="rounded-full bg-surface-strong px-2 py-0.5 text-[11px] font-medium text-fg-muted">
                Coming soon
              </span>
            )}
          </div>
          <h3 className="mt-3 font-display text-20 font-semibold tracking-[-0.01em] text-fg">
            {course.title}
          </h3>
          <p className="mt-2 line-clamp-3 text-[14px] leading-[1.625] text-fg-muted">
            {course.shortDescription ?? course.description}
          </p>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-5">
            <span className="inline-flex flex-wrap items-baseline gap-x-2 text-[14px] font-semibold tabular-nums text-fg">
              {programPriceLabel(course)}
              <PackageDiscount
                pkg={{ price: course.price ?? 0, listPrice: course.listPrice }}
                className="text-[13px] font-normal"
              />
            </span>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg-muted transition-colors duration-[var(--ws-duration-fast)] group-hover:text-fg">
              {href ? "Choose program" : "View program"}
              <ArrowRightIcon
                size={14}
                aria-hidden
                className="transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </span>
          </div>
        </div>
      </Link>
    </li>
  )
}
