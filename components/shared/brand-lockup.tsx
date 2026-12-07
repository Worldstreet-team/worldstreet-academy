import { AcademyLogo } from "@/components/shared/academy-logo"
import { BRAND } from "@/lib/brand"
import { cn } from "@/lib/utils"

type BrandLockupProps = {
  /** Eyebrow under the wordmark; defaults to the product eyebrow. */
  eyebrow?: string
  /** Spoken name for the mark. Empty (decorative) when the wrapper already labels the link. */
  alt?: string
  /** Sidebar variant: text block fills and truncates inside a collapsible rail. */
  truncate?: boolean
  className?: string
}

/**
 * The Academy lockup (2026-12-01): the green Academy app-icon mark 26px +
 * "WorldStreet" Manrope SemiBold 15 + the green uppercase app eyebrow. Was the
 * gold wsa-mark; gold is now WorldStreet's only. One implementation for the
 * marketing navbar/footer and all three sidebars.
 */
export function BrandLockup({ eyebrow = BRAND.eyebrow, alt = "", truncate = false, className }: BrandLockupProps) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <AcademyLogo variant="tile" size={26} label={alt || undefined} />
      <span className={cn("grid min-w-0 text-left leading-[1.25]", truncate && "flex-1")}>
        <span className={cn("font-display text-[15px] font-semibold tracking-tight", truncate && "truncate")}>
          {BRAND.wordmark}
        </span>
        <span className={cn("font-sans text-[10px] font-semibold uppercase tracking-[2px] text-brand-text", truncate && "truncate")}>
          {eyebrow}
        </span>
      </span>
    </span>
  )
}
