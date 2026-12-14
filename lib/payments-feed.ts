/**
 * The super admin's incoming-payments feed at /admin/payments (Owen,
 * 2026-12-14: "see payments that are coming in at any time"). Pure and
 * client-safe: no database, so the server action, the page and
 * scripts/test-payments-feed.ts share it.
 *
 * Every payment lands in one of three records: an Order (wallet charges,
 * upgrades, approved transfer proofs, opened paid-outside learners), a
 * ManualPayment proof not yet an order, or an AccessGrant not yet an order.
 */

export type FeedSource = "order" | "proof" | "grant"

/** Status filter groups across the three records. */
export const FEED_STATUSES = ["all", "paid", "in_progress", "failed", "refunded"] as const
export type FeedStatus = (typeof FEED_STATUSES)[number]

/** Method filter; "usdt" is both networks. */
export const FEED_METHODS = ["all", "wallet", "espee", "bank", "usdt"] as const
export type FeedMethod = (typeof FEED_METHODS)[number]

export function feedStatusOf(value: unknown): FeedStatus {
  return (FEED_STATUSES as readonly unknown[]).includes(value) ? (value as FeedStatus) : "all"
}

export function feedMethodOf(value: unknown): FeedMethod {
  return (FEED_METHODS as readonly unknown[]).includes(value) ? (value as FeedMethod) : "all"
}

export type FeedRow = {
  /** `${source}:${id}` — unique across the three records. */
  key: string
  source: FeedSource
  id: string
  /** The record's own status: an order's, a proof's (submitted…) or a grant's (waiting…). */
  status: string
  amountMinor: number
  currency: string
  /** "wallet" or a transfer method. */
  method: string
  payerName: string
  payerEmail: string
  /** The program, and the plan or upgrade, e.g. "Forex Mastery · Upgrade from Basic to Executive". */
  forWhat: string
  /** The business reference (never a charge id, receipt or gateway payload). */
  reference: string
  /** ISO — when the record was created. */
  at: string
}

const DAY_MS = 24 * 60 * 60 * 1000
// Africa/Lagos is UTC+1 all year (no daylight saving), the admins' and the overview's day.
const LAGOS_OFFSET_MS = 60 * 60 * 1000

/** Lagos midnight today, 6 and 29 days before: the starts of "today", "7 days" and "30 days". */
export function windowStarts(now: Date): { today: Date; d7: Date; d30: Date } {
  const midnight = Math.floor((now.getTime() + LAGOS_OFFSET_MS) / DAY_MS) * DAY_MS - LAGOS_OFFSET_MS
  return { today: new Date(midnight), d7: new Date(midnight - 6 * DAY_MS), d30: new Date(midnight - 29 * DAY_MS) }
}

export type CurrencyTotals = { currency: string; todayMinor: number; d7Minor: number; d30Minor: number }

/** Adds buckets per currency, never across currencies; biggest 30-day total first. */
export function totalsByCurrency(buckets: CurrencyTotals[]): CurrencyTotals[] {
  const by = new Map<string, CurrencyTotals>()
  for (const b of buckets) {
    const currency = (b.currency || "USD").toUpperCase()
    const t = by.get(currency) ?? { currency, todayMinor: 0, d7Minor: 0, d30Minor: 0 }
    t.todayMinor += b.todayMinor
    t.d7Minor += b.d7Minor
    t.d30Minor += b.d30Minor
    by.set(currency, t)
  }
  return [...by.values()].sort((a, b) => b.d30Minor - a.d30Minor || a.currency.localeCompare(b.currency))
}

/** One page of the merged feed: each source already sorted newest first and fetched `page * pageSize` deep. */
export function mergeFeedPage(sources: FeedRow[][], page: number, pageSize: number): FeedRow[] {
  return sources
    .flat()
    .sort((a, b) => b.at.localeCompare(a.at) || b.key.localeCompare(a.key))
    .slice((page - 1) * pageSize, page * pageSize)
}

/** A row that arrived after the admin opened the page (`seenUntil`, the server's clock at the first load). */
export function isNewSince(row: Pick<FeedRow, "at">, seenUntil: string | null): boolean {
  return seenUntil !== null && row.at > seenUntil
}
