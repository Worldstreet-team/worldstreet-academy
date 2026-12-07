import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// worldstreet token names, so p-4 and p-card-sm conflict and text-14 is a size, not a color.
// kept inline because this file ships in the registry; npm run tokens:check fails if they drift from tokens/*.json
const SPACING_ROLES = ["control-x-sm", "control-x", "control-x-lg", "icon-gap", "stack-xs", "stack-sm", "stack-grid", "stack-md", "stack-lg", "stack-xl", "card-sm", "card", "section", "gutter"];
const TEXT_SIZES = ["12", "14", "16", "20", "24", "32", "40", "48", "60", "76"];
const RADIUS_ROLES = ["control", "panel", "card", "dialog", "pill"];
const SHADOW_ROLES = ["raised", "overlay", "modal"];
const OPACITY_ROLES = ["disabled", "dim"];
const DURATION_ROLES = ["fast", "standard", "slow", "considered", "spin", "pulse"];
const EASE_ROLES = ["standard", "exit", "in-out"];
const Z_ROLES = ["header", "floating", "overlay", "popover", "toast", "tooltip", "skip"];
const SIZE_NAMES = {"size":["control-xs","control-sm","control-md","control-lg","control-xl","icon-sm","icon-md","icon-lg","icon-xl","icon-2xl","glyph-xs","glyph-sm","avatar-xs","avatar-sm","avatar-md","avatar-lg","avatar-xl","avatar-2xl","indicator-xs","indicator-sm"],"h":["control-xs","control-sm","control-md","control-lg","control-xl","target","header"],"w":["sidebar","rail"],"min-w":["target"],"max-w":["sheet"]};

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: SPACING_ROLES,
      text: TEXT_SIZES,
      container: ["shell", "page", "reading", ...SIZE_NAMES["max-w"]],
      radius: RADIUS_ROLES,
      shadow: SHADOW_ROLES,
      ease: EASE_ROLES,
    },
    classGroups: {
      z: [{ z: Z_ROLES }],
      duration: [{ duration: DURATION_ROLES }],
      opacity: [{ opacity: OPACITY_ROLES }],
      size: [{ size: SIZE_NAMES.size }],
      h: [{ h: SIZE_NAMES.h }],
      "min-h": [{ "min-h": SIZE_NAMES.h }],
      w: [{ w: SIZE_NAMES.w }],
      "min-w": [{ "min-w": SIZE_NAMES["min-w"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatNumber(value: number) {
  return value.toLocaleString("en-US");
}

// The Academy's own helpers (kept when the design system's utils landed, 7 Dec 2026).

/**
 * Social-style count abbreviation per the DS numeric rules (02-typography):
 * counts >= 10,000 abbreviate to one decimal ("12.4K", "1.2M"); smaller
 * counts keep locale separators. Never use for wallet balances.
 */
export function abbreviateCount(n: number): string {
  if (n >= 1_000_000) return `${(Math.floor(n / 100_000) / 10).toLocaleString("en-US")}M`
  if (n >= 10_000) return `${(Math.floor(n / 100) / 10).toLocaleString("en-US")}K`
  return n.toLocaleString("en-US")
}

/**
 * A moment as the browser's local `YYYY-MM-DDTHH:mm`, the value a
 * `<input type="datetime-local">` reads as local time. `toISOString()` gives
 * UTC wall time instead, which put an interview picker's earliest time an hour
 * in the past in Lagos (live QA, 2026-11-12). Browser-only: it uses the
 * viewer's time zone.
 */
export function datetimeLocalValue(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
}
