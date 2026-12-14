import "server-only"

import connectDB from "@/lib/db"
import {
  MARKETPLACE_SHARE_ACADEMY,
  MARKETPLACE_SHARE_OWN_LINK,
  MarketplaceCommission,
  REFERRAL_RATE_BY_PLAN,
} from "@/lib/db/models"

/** What a marketplace seller keeps of a sale, 0–1: through their own link, and when the Academy made it. */
export type MarketplaceShares = { ownLink: number; academy: number }

/** The rates before an admin ever changes them (owner, 2026-10-05). */
export const DEFAULT_MARKETPLACE_SHARES: MarketplaceShares = {
  ownLink: MARKETPLACE_SHARE_OWN_LINK,
  academy: MARKETPLACE_SHARE_ACADEMY,
}

/**
 * The lowest commission the Academy may keep on a sale it made: that sale can
 * owe a partner the referral commission, which comes out of the Academy's cut.
 */
export const MIN_ACADEMY_SALE_PERCENT = Math.round(Math.max(...Object.values(REFERRAL_RATE_BY_PLAN)) * 100)

/** A commission in whole percent as the seller's share, 0–1. */
export function shareFromCommission(percent: number): number {
  return (100 - percent) / 100
}

/**
 * The marketplace shares in force: the admin's setting (/admin/instructor-pay),
 * else the defaults. Never throws: a sale is booked after the money has moved,
 * so a failed read falls back to the defaults instead of failing the purchase.
 */
export async function marketplaceShares(): Promise<MarketplaceShares> {
  try {
    await connectDB()
    const row = await MarketplaceCommission.findOne({ key: "academy" }).select("ownLinkPercent academySalePercent").lean()
    if (!row) return DEFAULT_MARKETPLACE_SHARES
    return { ownLink: shareFromCommission(row.ownLinkPercent), academy: shareFromCommission(row.academySalePercent) }
  } catch (err) {
    console.error("[Commission] couldn't read the marketplace commission, using the defaults:", err)
    return DEFAULT_MARKETPLACE_SHARES
  }
}
