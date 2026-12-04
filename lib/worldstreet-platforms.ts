import type { AppIcon } from "@/components/icons"

export type WorldStreetPlatform = {
  id: string
  name: string
  href: string
  /** The hub draws its own gold W, so it carries no glyph. */
  icon?: AppIcon
  /** The platform's own colour, for its glyph in the switcher grid. */
  color?: string
}

/** The hub's Vivid chat; `?q=` puts a question in its composer without sending it. */
export const VIVID_CHAT_URL = "https://worldstreetgold.com/vivid"

/**
 * Every other WorldStreet platform, for the rail's platform switcher (the
 * Academy is the panel's header, not a tile). The list and hosts follow the
 * hub's registry (ws-dashboard/lib/platforms.ts); the names follow Owen's
 * switcher mock-up (2026-12-01). The first eight show before "See all".
 */
export const WORLDSTREET_PLATFORMS: readonly WorldStreetPlatform[] = [
  { id: "worldstreet", name: "WorldStreet", href: "https://worldstreetgold.com/welcome" },
  { id: "crypto", name: "Crypto", href: "https://dashboard.worldstreetgold.com", icon: "bitcoin", color: "#D97706" },
  { id: "forex", name: "Forex", href: "https://portal.worldstreetgold.com", icon: "candlestick-chart", color: "#0284C7" },
  { id: "prediction", name: "Predictions", href: "https://prediction.worldstreetgold.com", icon: "trending-up", color: "#7C3AED" },
  { id: "vision", name: "VSion", href: "https://vision.worldstreetgold.com", icon: "play", color: "#E11D48" },
  { id: "social", name: "WorldSpace", href: "https://social.worldstreetgold.com", icon: "chat", color: "#2563EB" },
  { id: "arcade", name: "Arcade", href: "https://arcade.worldstreetgold.com", icon: "gamepad", color: "#EA580C" },
  { id: "tap", name: "Fastest Tapper", href: "https://tap.worldstreetgold.com", color: "#65A30D" },
  { id: "shop", name: "WorldStore", href: "https://shop.worldstreetgold.com", icon: "shopping-bag", color: "#9333EA" },
  { id: "movie", name: "Studio", href: "https://movie.worldstreetgold.com", icon: "clapperboard", color: "#DB2777" },
  { id: "meet", name: "WorldMeet", href: "https://meet.worldstreetgold.com", icon: "video", color: "#0891B2" },
  { id: "work", name: "WorldWork", href: "https://work.worldstreetgold.com", icon: "toolbox", color: "#DC2626" },
  { id: "xtreme", name: "Xstream", href: "https://xtream.worldstreetgold.com", icon: "live", color: "#C026D3" },
  { id: "health", name: "WorldHealth", href: "https://health.worldstreetgold.com", icon: "heart-pulse", color: "#0D9488" },
  { id: "embassy", name: "E-Embassy", href: "https://embassy.worldstreetgold.com", icon: "globe", color: "#4F46E5" },
]

const RECENT_KEY = "wsa:platforms:recent"
const RECENT_CAP = 4

/**
 * Platforms this device opened from the switcher, newest first. A
 * convenience kept in localStorage only (the hub's own list lives on its
 * domain, out of reach); unknown ids and junk are dropped, and a blocked
 * storage just means no "recently" row.
 */
export function readRecentPlatforms(): WorldStreetPlatform[] {
  try {
    const ids: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]")
    if (!Array.isArray(ids)) return []
    return ids
      .map((id) => WORLDSTREET_PLATFORMS.find((p) => p.id === id))
      .filter((p): p is WorldStreetPlatform => !!p)
      .slice(0, RECENT_CAP)
  } catch {
    return []
  }
}

export function recordRecentPlatform(id: string) {
  try {
    const ids = [id, ...readRecentPlatforms().map((p) => p.id).filter((x) => x !== id)].slice(0, RECENT_CAP)
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(ids))
  } catch {
    /* storage off: the row just won't remember it */
  }
}
