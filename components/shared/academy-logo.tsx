import { cn } from "@/lib/utils"

/*
 * The Academy mark (2026-12-01): two rounded, slanted blocks — an open book
 * that forms a tick. Redrawn as SVG from Owen's screenshot
 * (_notes/academy-redesign/academy-logo.jpg); swap these paths for the
 * original file's when it arrives. Static copies live in public/brand/academy-*.
 */
const LEFT = "M34.8 177.4Q40 154 61.4 164.8L178.4 224.1Q190 230 187.1 242.7L149.7 405.3Q147 417 136.6 411.1L13.1 341.4Q0 334 3.3 319.4Z"
const RIGHT = "M220.2 231.8Q222 222 229 214.8L431.7 6.5Q438 0 436.2 8.8L370.9 320.3Q368 334 355.2 339.6L195.2 410Q186 414 187.8 404.2Z"

type AcademyLogoProps = {
  /** "mark": the bare blocks in currentColor. "tile": white blocks on the green app-icon square. */
  variant?: "mark" | "tile"
  size?: number
  /** Spoken name. Leave empty (decorative) when the wrapper already labels the link. */
  label?: string
  className?: string
}

export function AcademyLogo({ variant = "mark", size = 24, label, className }: AcademyLogoProps) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true }
  if (variant === "tile") {
    return (
      <svg viewBox="0 0 100 100" width={size} height={size} className={cn("shrink-0", className)} {...a11y}>
        <rect width="100" height="100" rx="23" fill="var(--color-green-500)" />
        <g transform="translate(24.2 25.5) scale(.1178)" fill="#fff">
          <path d={LEFT} />
          <path d={RIGHT} />
        </g>
      </svg>
    )
  }
  return (
    <svg viewBox="-11 -22 460 460" width={size} height={size} fill="currentColor" className={cn("shrink-0", className)} {...a11y}>
      <path d={LEFT} />
      <path d={RIGHT} />
    </svg>
  )
}
