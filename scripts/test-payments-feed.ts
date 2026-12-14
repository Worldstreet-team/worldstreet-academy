/**
 * Self-check for lib/payments-feed.ts (the super admin's incoming payments).
 * Run: npx tsx scripts/test-payments-feed.ts
 */
import assert from "node:assert/strict"
import {
  feedMethodOf,
  feedStatusOf,
  isNewSince,
  mergeFeedPage,
  totalsByCurrency,
  windowStarts,
  type FeedRow,
} from "../lib/payments-feed"

const row = (source: FeedRow["source"], id: string, at: string): FeedRow => ({
  key: `${source}:${id}`,
  source,
  id,
  status: "paid",
  amountMinor: 100,
  currency: "USD",
  method: "wallet",
  payerName: "A",
  payerEmail: "a@example.com",
  forWhat: "Course",
  reference: "ref",
  at,
})

// Merging: three sources interleave newest first, and pages don't overlap.
const orders = [row("order", "o2", "2026-12-14T10:00:00.000Z"), row("order", "o1", "2026-12-12T10:00:00.000Z")]
const proofs = [row("proof", "p1", "2026-12-13T10:00:00.000Z")]
const grants = [row("grant", "g1", "2026-12-14T09:00:00.000Z")]
assert.deepEqual(
  mergeFeedPage([orders, proofs, grants], 1, 10).map((r) => r.key),
  ["order:o2", "grant:g1", "proof:p1", "order:o1"]
)
assert.deepEqual(mergeFeedPage([orders, proofs, grants], 1, 2).map((r) => r.key), ["order:o2", "grant:g1"])
assert.deepEqual(mergeFeedPage([orders, proofs, grants], 2, 2).map((r) => r.key), ["proof:p1", "order:o1"])

// Totals: added per currency, never across currencies.
assert.deepEqual(
  totalsByCurrency([
    { currency: "USD", todayMinor: 100, d7Minor: 200, d30Minor: 300 },
    { currency: "NGN", todayMinor: 5000, d7Minor: 5000, d30Minor: 9000 },
    { currency: "usd", todayMinor: 1, d7Minor: 2, d30Minor: 3 },
  ]),
  [
    { currency: "NGN", todayMinor: 5000, d7Minor: 5000, d30Minor: 9000 },
    { currency: "USD", todayMinor: 101, d7Minor: 202, d30Minor: 303 },
  ]
)

// Windows: Lagos days (UTC+1). 23:30 UTC on 13 Dec is already 14 Dec in Lagos.
const w = windowStarts(new Date("2026-12-13T23:30:00.000Z"))
assert.equal(w.today.toISOString(), "2026-12-13T23:00:00.000Z")
assert.equal(w.d7.toISOString(), "2026-12-07T23:00:00.000Z")
assert.equal(w.d30.toISOString(), "2026-11-14T23:00:00.000Z")
assert.equal(windowStarts(new Date("2026-12-13T22:30:00.000Z")).today.toISOString(), "2026-12-12T23:00:00.000Z")

// "New": only rows created after the first load; nothing before the first load.
const seen = "2026-12-14T09:30:00.000Z"
assert.equal(isNewSince(orders[0], seen), true)
assert.equal(isNewSince(grants[0], seen), false)
assert.equal(isNewSince(orders[0], null), false)

// Filters: anything not allowlisted (an operator object, junk) reads as "all".
assert.equal(feedStatusOf({ $ne: null }), "all")
assert.equal(feedStatusOf("paid"), "paid")
assert.equal(feedMethodOf("usdt"), "usdt")
assert.equal(feedMethodOf("usdt_trc20"), "all")

console.log("payments-feed: all checks passed")
