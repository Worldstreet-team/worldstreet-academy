"use server"

import connectDB from "@/lib/db"
import { Order, PaymentEvent, Enrollment, Earning, ManualPayment, AccessGrant } from "@/lib/db/models"
import type { PackageKey } from "@/lib/db/models"
import { requireAdmin, requireSuperAdmin } from "@/lib/auth/admin"
import { TRANSFER_METHODS } from "@/lib/payment-channels"
import { PACKAGE_LABEL } from "@/lib/entitlements"
import { getWalletCharge, listUserCharges, walletEnabled, type UserChargeItem } from "@/lib/wallet"
import {
  feedMethodOf,
  feedStatusOf,
  mergeFeedPage,
  totalsByCurrency,
  windowStarts,
  type CurrencyTotals,
  type FeedMethod,
  type FeedRow,
  type FeedStatus,
} from "@/lib/payments-feed"

const PAGE_SIZE = 20

export type AdminOrderRow = {
  id: string
  reference: string
  status: string
  amountMinor: number
  currency: string
  chargeId: string | null
  packageKey: PackageKey | null
  buyerName: string
  buyerEmail: string
  courseTitle: string
  createdAt: string
}

export async function adminListOrders(filters?: {
  status?: string
  page?: number
}): Promise<{ orders: AdminOrderRow[]; total: number; page: number; pageCount: number }> {
  const empty = { orders: [], total: 0, page: 1, pageCount: 1 }
  try {
    await connectDB()
    await requireAdmin()

    const page = Math.max(1, filters?.page ?? 1)
    const query: Record<string, unknown> = {}
    if (filters?.status && filters.status !== "all") query.status = filters.status

    const [rows, total] = await Promise.all([
      Order.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("user", "firstName lastName email")
        .populate("course", "title")
        .lean(),
      Order.countDocuments(query),
    ])

    return {
      orders: rows.map((o) => {
        const buyer = o.user as unknown as { firstName?: string; lastName?: string; email?: string } | null
        const course = o.course as unknown as { title?: string } | null
        return {
          id: o._id.toString(),
          reference: o.reference,
          status: o.status,
          amountMinor: o.amountMinor,
          currency: o.currency,
          chargeId: o.chargeId,
          packageKey: o.packageKey ?? null,
          buyerName: buyer ? `${buyer.firstName ?? ""} ${buyer.lastName ?? ""}`.trim() || "Unknown" : "Unknown",
          buyerEmail: buyer?.email ?? "",
          courseTitle: course?.title ?? "Course",
          createdAt: o.createdAt.toISOString(),
        }
      }),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    }
  } catch (error) {
    console.error("Admin list orders error:", error)
    return empty
  }
}

export type AdminOrderDetail = AdminOrderRow & {
  history: { status: string; at: string; note?: string }[]
  events: { id: string; type: string; createdAt: string }[]
  enrollment: { id: string; status: string } | null
  earning: { id: string; status: string; netMinor: number } | null
  /** Whether the refund button should be offered. */
  refundable: boolean
}

export async function adminGetOrderDetail(orderId: string): Promise<AdminOrderDetail | null> {
  try {
    await connectDB()
    await requireAdmin()
    // 2026-11-12: ids are checked as 24-hex first; an object is read as a Mongo operator.
    if (typeof orderId !== "string" || !/^[a-f0-9]{24}$/.test(orderId)) return null

    const o = await Order.findById(orderId)
      .populate("user", "firstName lastName email")
      .populate("course", "title")
      .lean()
    if (!o) return null

    const [events, enrollment] = await Promise.all([
      PaymentEvent.find({ order: o._id }).sort({ createdAt: 1 }).lean(),
      o.chargeId ? Enrollment.findOne({ transactionId: o.chargeId }).lean() : null,
    ])
    const earning = enrollment
      ? await Earning.findOne({ enrollment: enrollment._id, kind: "sale" }).sort({ createdAt: -1 }).lean()
      : null

    const buyer = o.user as unknown as { firstName?: string; lastName?: string; email?: string } | null
    const course = o.course as unknown as { title?: string } | null

    return {
      id: o._id.toString(),
      reference: o.reference,
      status: o.status,
      amountMinor: o.amountMinor,
      currency: o.currency,
      chargeId: o.chargeId,
      packageKey: o.packageKey ?? null,
      buyerName: buyer ? `${buyer.firstName ?? ""} ${buyer.lastName ?? ""}`.trim() || "Unknown" : "Unknown",
      buyerEmail: buyer?.email ?? "",
      courseTitle: course?.title ?? "Course",
      createdAt: o.createdAt.toISOString(),
      history: (o.history ?? []).map((h) => ({
        status: h.status,
        at: new Date(h.at).toISOString(),
        note: h.note,
      })),
      events: events.map((e) => ({
        id: e._id.toString(),
        type: e.type,
        createdAt: e.createdAt.toISOString(),
      })),
      enrollment: enrollment
        ? { id: enrollment._id.toString(), status: enrollment.status }
        : null,
      earning: earning
        ? { id: earning._id.toString(), status: earning.status, netMinor: earning.netMinor }
        : null,
      refundable:
        !!enrollment &&
        enrollment.status !== "refunded" &&
        !!o.chargeId &&
        ["paid", "enrolled"].includes(o.status),
    }
  } catch (error) {
    console.error("Admin get order detail error:", error)
    return null
  }
}

export type AdminEarningRow = {
  id: string
  instructorName: string
  courseTitle: string
  kind: string
  netMinor: number
  status: string
  availableAt: string
  clearedAt: string | null
  createdAt: string
}

export async function adminListEarnings(filters?: {
  status?: string
  page?: number
}): Promise<{ earnings: AdminEarningRow[]; total: number; page: number; pageCount: number }> {
  const empty = { earnings: [], total: 0, page: 1, pageCount: 1 }
  try {
    await connectDB()
    await requireAdmin()

    const page = Math.max(1, filters?.page ?? 1)
    const query: Record<string, unknown> = {}
    if (filters?.status && filters.status !== "all") query.status = filters.status

    const [rows, total] = await Promise.all([
      Earning.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate("instructor", "firstName lastName")
        .populate("course", "title")
        .lean(),
      Earning.countDocuments(query),
    ])

    return {
      earnings: rows.map((e) => {
        const instructor = e.instructor as unknown as { firstName?: string; lastName?: string } | null
        const course = e.course as unknown as { title?: string } | null
        return {
          id: e._id.toString(),
          instructorName: instructor
            ? `${instructor.firstName ?? ""} ${instructor.lastName ?? ""}`.trim() || "Unknown"
            : "Unknown",
          courseTitle: course?.title ?? "Course",
          kind: e.kind,
          netMinor: e.netMinor,
          status: e.status,
          availableAt: e.availableAt.toISOString(),
          clearedAt: e.clearedAt ? e.clearedAt.toISOString() : null,
          createdAt: e.createdAt.toISOString(),
        }
      }),
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    }
  } catch (error) {
    console.error("Admin list earnings error:", error)
    return empty
  }
}

export type ReconcileFinding = {
  severity: "error" | "warning"
  message: string
}

/**
 * Report-only port of scripts/reconcile-orders.mjs — compares paid orders
 * against the wallet service's charge records. Healing stays in the script
 * (run `node scripts/reconcile-orders.mjs --heal` from ops) so the UI can
 * never mutate money state by accident.
 */
export async function adminRunReconciliation(): Promise<{
  success: boolean
  error?: string
  findings: ReconcileFinding[]
  checkedOrders: number
}> {
  try {
    await connectDB()
    await requireAdmin()

    if (!walletEnabled()) {
      return {
        success: false,
        error: "Wallet service is not configured (WALLET_BASE_URL / WALLET_SERVICE_TOKEN)",
        findings: [],
        checkedOrders: 0,
      }
    }

    const findings: ReconcileFinding[] = []
    // Transfer orders (ESPEE, bank, USDT) never touch the wallet (no chargeId
    // by design), so there is nothing to reconcile them against. Older orders
    // have no paymentMethod.
    const orders = await Order.find({
      status: { $in: ["paid", "enrolled", "refunded"] },
      paymentMethod: { $nin: [...TRANSFER_METHODS] },
    })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean()

    for (const order of orders) {
      const label = `${order.reference}`
      if (!order.chargeId) {
        findings.push({ severity: "error", message: `${label}: status=${order.status} but has no chargeId` })
        continue
      }
      try {
        const charge = await getWalletCharge(order.authUserId, order.chargeId)
        if (charge.amountMinor !== order.amountMinor) {
          findings.push({
            severity: "error",
            message: `${label}: amount mismatch academy=${order.amountMinor} wallet=${charge.amountMinor}`,
          })
        }
        const enrollment = await Enrollment.findOne({ transactionId: order.chargeId }).lean()
        if (charge.status === "refunded" && enrollment && enrollment.status !== "refunded") {
          findings.push({
            severity: "error",
            message: `${label}: wallet charge refunded but enrollment still grants access — run reconcile --heal`,
          })
        }
        if (charge.status === "succeeded" && order.status === "paid" && !enrollment) {
          findings.push({
            severity: "warning",
            message: `${label}: charged but never enrolled (orphaned charge — refund or enroll)`,
          })
        }
      } catch {
        findings.push({ severity: "warning", message: `${label}: wallet lookup failed` })
      }
    }

    // Charged, but the order says "failed" (2026-11-08): the debit succeeded
    // and the save after it didn't, or the wallet completed it after our
    // timeout. The learner was told to retry, and a retry within 24h replays
    // the same charge and moves the order on, so a failed order still here
    // with a successful charge no seat holds means a learner paid for
    // nothing: refund the charge or enrol them. Declines moved no money.
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const failedOrders = await Order.find({
      status: "failed",
      failureCode: { $ne: "insufficient_funds" },
      paymentMethod: { $nin: [...TRANSFER_METHODS] },
      createdAt: { $gte: since },
    })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean()
    const chargesByUser = new Map<string, UserChargeItem[] | null>()
    for (const order of failedOrders) {
      const label = `${order.reference}`
      let candidates: string[]
      if (order.chargeId) {
        try {
          const charge = await getWalletCharge(order.authUserId, order.chargeId)
          candidates = charge.status === "succeeded" ? [charge.id] : []
        } catch {
          findings.push({ severity: "warning", message: `${label}: failed order with a charge; wallet lookup failed` })
          continue
        }
      } else {
        // No charge id came back (a timeout): look for one by course and amount.
        let list = chargesByUser.get(order.authUserId)
        if (list === undefined) {
          list = await listUserCharges(order.authUserId, 50).catch(() => null)
          chargesByUser.set(order.authUserId, list)
        }
        if (list === null) {
          findings.push({ severity: "warning", message: `${label}: failed with an unknown outcome; wallet charge list unavailable` })
          continue
        }
        candidates = list
          .filter(
            (c) =>
              c.status === "succeeded" &&
              String(c.metadata?.courseId ?? "") === String(order.course) &&
              c.amountMinor === order.amountMinor
          )
          .map((c) => c.id)
      }
      for (const chargeId of candidates) {
        const [held, tracked] = await Promise.all([
          Enrollment.exists({ transactionId: chargeId }),
          Order.exists({ chargeId, status: { $in: ["paid", "enrolled", "refunded"] } }),
        ])
        if (held || tracked) continue
        findings.push({
          severity: "error",
          message: `${label}: marked failed, but wallet charge ${chargeId} succeeded and no enrollment holds it. The learner paid: refund the charge or enrol them.`,
        })
      }
    }

    // Paid enrollments without an order record
    const paidEnrollments = await Enrollment.find({
      pricePaid: { $gt: 0 },
      legacyUnpaid: { $ne: true },
      transactionId: { $nin: [null, ""] },
    })
      .limit(500)
      .lean()
    for (const e of paidEnrollments) {
      const order = await Order.findOne({ chargeId: e.transactionId }).lean()
      if (!order) {
        findings.push({
          severity: "warning",
          message: `enrollment ${e._id}: has charge ${e.transactionId} but no order record`,
        })
      }
    }

    return { success: true, findings, checkedOrders: orders.length + failedOrders.length }
  } catch (error) {
    console.error("Admin reconciliation error:", error)
    return { success: false, error: "Reconciliation failed", findings: [], checkedOrders: 0 }
  }
}

/* ═════════════ Incoming payments feed (super admin) ═════════════ */

/** The deepest page the feed serves: each source is read `page * PAGE_SIZE` rows deep. */
const FEED_MAX_PAGE = 50

type Populated = { firstName?: string; lastName?: string; email?: string; title?: string } | null
const nameOf = (u: Populated) => (u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "")
const planOf = (key: PackageKey | null | undefined) => (key ? PACKAGE_LABEL[key] : null)
const joinFor = (course: Populated, plan: string | null) =>
  [course?.title ?? "A course no longer listed", plan].filter(Boolean).join(" · ")

const ORDER_STATUS_GROUP: Record<FeedStatus, string[] | null> = {
  all: null,
  paid: ["paid", "enrolled"],
  in_progress: ["pending", "payment_requested"],
  failed: ["failed", "cancelled"],
  refunded: ["refunded"],
}

function orderQuery(status: FeedStatus, method: FeedMethod): Record<string, unknown> {
  const q: Record<string, unknown> = {}
  const statuses = ORDER_STATUS_GROUP[status]
  if (statuses) q.status = { $in: statuses }
  // Orders written before paymentMethod existed have none: they were wallet charges.
  if (method === "wallet") q.paymentMethod = { $in: ["wallet", null] }
  else if (method === "usdt") q.paymentMethod = { $in: ["usdt_trc20", "usdt_bep20"] }
  else if (method !== "all") q.paymentMethod = method
  return q
}

/** A transfer method filter on a proof or grant; null = this source has none of that method. */
function transferMethodQuery(method: FeedMethod, legacyEspee: boolean): Record<string, unknown> | null {
  if (method === "all") return {}
  if (method === "wallet") return null
  if (method === "usdt") return { method: { $in: ["usdt_trc20", "usdt_bep20"] } }
  // Older proofs have no method: they were ESPEE.
  if (method === "espee" && legacyEspee) return { method: { $in: ["espee", null] } }
  return { method }
}

/**
 * Transfer proofs not yet an order: waiting on review, declined, or approved
 * onto a seat the learner already had (no order is written then).
 */
function proofQuery(status: FeedStatus, method: FeedMethod): Record<string, unknown> | null {
  const byStatus: Record<FeedStatus, Record<string, unknown> | null> = {
    all: { $or: [{ status: { $in: ["submitted", "rejected"] } }, { status: "approved", order: null }] },
    paid: { status: "approved", order: null },
    in_progress: { status: "submitted" },
    failed: { status: "rejected" },
    refunded: null,
  }
  const s = byStatus[status]
  const m = transferMethodQuery(method, true)
  return s && m ? { ...s, ...m } : null
}

/**
 * Paid-outside learners an admin recorded and that are not yet an order:
 * waiting for the learner's first sign-in, or opened onto a seat they already
 * had. Cancelled ones were withdrawn, not paid.
 */
function grantQuery(status: FeedStatus, method: FeedMethod): Record<string, unknown> | null {
  if (status !== "all" && status !== "paid") return null
  const m = transferMethodQuery(method, false)
  return m ? { $or: [{ status: "waiting" }, { status: "opened", order: null }], ...m } : null
}

export type IncomingPayments = {
  rows: FeedRow[]
  total: number
  page: number
  pageCount: number
  /** Paid and enrolled orders per currency, Lagos days. */
  totals: CurrencyTotals[]
  /** The server's clock when this was read, for the "new" marker. */
  now: string
}

/**
 * Every incoming payment of every kind, newest first (Owen, 2026-12-14). Read
 * only. Super admin only: it includes transfer proofs and paid-outside
 * learners, which the CTO gave the super admin alone (2026-11-08).
 */
export async function adminListIncomingPayments(filters?: {
  status?: string
  method?: string
  page?: number
}): Promise<IncomingPayments | null> {
  try {
    const now = new Date()
    await connectDB()
    await requireSuperAdmin()

    // Allowlisted: a browser can send anything here, including a Mongo operator object.
    const status = feedStatusOf(filters?.status)
    const method = feedMethodOf(filters?.method)
    const page = Math.min(FEED_MAX_PAGE, Math.max(1, Math.floor(Number(filters?.page)) || 1))
    const depth = page * PAGE_SIZE

    const oq = orderQuery(status, method)
    const pq = proofQuery(status, method)
    const gq = grantQuery(status, method)
    const { today, d7, d30 } = windowStarts(now)

    const [orders, orderCount, proofs, proofCount, grants, grantCount, totalsAgg] = await Promise.all([
      Order.find(oq)
        .sort({ createdAt: -1 })
        .limit(depth)
        .select("user course reference status amountMinor currency paymentMethod packageKey kind fromPackageKey createdAt")
        .populate("user", "firstName lastName email")
        .populate("course", "title")
        .lean(),
      Order.countDocuments(oq),
      pq
        ? ManualPayment.find(pq)
            .sort({ createdAt: -1 })
            .limit(depth)
            .select("user course status amountMinor currency method packageKey packageName createdAt")
            .populate("user", "firstName lastName email")
            .populate("course", "title")
            .lean()
        : [],
      pq ? ManualPayment.countDocuments(pq) : 0,
      gq
        ? AccessGrant.find(gq)
            .sort({ createdAt: -1 })
            .limit(depth)
            .select("name email course status amountMinor method packageKey packageName reference createdAt")
            .populate("course", "title")
            .lean()
        : [],
      gq ? AccessGrant.countDocuments(gq) : 0,
      Order.aggregate([
        { $match: { status: { $in: ["paid", "enrolled"] }, createdAt: { $gte: d30 } } },
        {
          $group: {
            _id: { $ifNull: ["$currency", "USD"] },
            todayMinor: { $sum: { $cond: [{ $gte: ["$createdAt", today] }, "$amountMinor", 0] } },
            d7Minor: { $sum: { $cond: [{ $gte: ["$createdAt", d7] }, "$amountMinor", 0] } },
            d30Minor: { $sum: "$amountMinor" },
          },
        },
      ]),
    ])

    const orderRows = orders.map((o): FeedRow => {
      const buyer = o.user as unknown as Populated
      const plan =
        o.kind === "upgrade"
          ? `Upgrade${planOf(o.fromPackageKey) ? ` from ${planOf(o.fromPackageKey)}` : ""}${planOf(o.packageKey) ? ` to ${planOf(o.packageKey)}` : ""}`
          : planOf(o.packageKey)
      return {
        key: `order:${o._id}`,
        source: "order",
        id: o._id.toString(),
        status: o.status,
        amountMinor: o.amountMinor,
        currency: o.currency || "USD",
        method: o.paymentMethod ?? "wallet",
        payerName: nameOf(buyer) || "Unknown",
        payerEmail: buyer?.email ?? "",
        forWhat: joinFor(o.course as unknown as Populated, plan),
        reference: o.reference,
        at: o.createdAt.toISOString(),
      }
    })
    const proofRows = proofs.map((p): FeedRow => {
      const learner = p.user as unknown as Populated
      return {
        key: `proof:${p._id}`,
        source: "proof",
        id: p._id.toString(),
        status: p.status,
        amountMinor: p.amountMinor,
        currency: p.currency || "USD",
        method: p.method ?? "espee",
        payerName: nameOf(learner) || "Unknown",
        payerEmail: learner?.email ?? "",
        forWhat: joinFor(p.course as unknown as Populated, p.packageName ?? planOf(p.packageKey)),
        reference: `Transfer proof ${p._id}`,
        at: p.createdAt.toISOString(),
      }
    })
    const grantRows = grants.map((g): FeedRow => ({
      key: `grant:${g._id}`,
      source: "grant",
      id: g._id.toString(),
      status: g.status,
      amountMinor: g.amountMinor,
      // Grants are recorded in US cents and carry no currency.
      currency: "USD",
      method: g.method,
      payerName: g.name || g.email,
      payerEmail: g.email,
      forWhat: joinFor(g.course as unknown as Populated, g.packageName ?? planOf(g.packageKey)),
      reference: g.reference ? `Recorded by an admin · ${g.reference}` : "Recorded by an admin",
      at: g.createdAt.toISOString(),
    }))

    const total = orderCount + proofCount + grantCount
    return {
      rows: mergeFeedPage([orderRows, proofRows, grantRows], page, PAGE_SIZE),
      total,
      page,
      pageCount: Math.min(FEED_MAX_PAGE, Math.max(1, Math.ceil(total / PAGE_SIZE))),
      totals: totalsByCurrency(
        (totalsAgg as (Omit<CurrencyTotals, "currency"> & { _id: string })[]).map(({ _id, ...t }) => ({
          currency: _id,
          ...t,
        }))
      ),
      now: now.toISOString(),
    }
  } catch (error) {
    console.error("Admin incoming payments error:", error)
    return null
  }
}
