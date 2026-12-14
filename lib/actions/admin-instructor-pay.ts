"use server"

import { revalidatePath } from "next/cache"
import { Types } from "mongoose"
import { z } from "zod/v4"
import connectDB from "@/lib/db"
import { Course, InstructorPayment, MarketplaceCommission, User, type InstructorPaymentStatus } from "@/lib/db/models"
import { requireAdmin, requireSuperAdmin } from "@/lib/auth/admin"
import { isSuperAdmin } from "@/lib/admin-levels"
import { notifyAdmins, notifyUser } from "@/lib/notify"
import { createWalletCredit, walletEnabled } from "@/lib/wallet"
import { DEFAULT_MARKETPLACE_SHARES, MIN_ACADEMY_SALE_PERCENT } from "@/lib/marketplace-shares"

/*
 * Instructor pay and the marketplace commission (team, 2026-12-13).
 *
 * Instructor pay: the Academy's own instructors are paid what was agreed with
 * each of them, never a share of each sale (`paysSellerShare`, lib/referrals.ts).
 * Any admin enters a payment; a SUPER admin who is neither the admin who
 * entered it nor the payee approves it, and only then is the instructor's
 * WorldStreet wallet credited. Four eyes, and fail closed: with the wallet off
 * nothing can be approved, and a payment is marked paid only once the wallet
 * took the credit (the reference is deterministic, so a retry can't pay twice).
 *
 * Marketplace commission: the Academy's cut of a marketplace sale, a super
 * admin's setting. It applies to sales booked after the change.
 */

const OBJECT_ID = /^[a-f0-9]{24}$/i
/** shortcut: one sanity cap on a single payment; raise it here if a real payment is ever larger. */
const MAX_PAYMENT_MINOR = 50_000_00
const PAGE_SIZE = 100

type Result<T> = { success: true; data: T } | { success: false; error: string }

export type InstructorPayRow = {
  id: string
  instructor: { id: string; name: string; email: string }
  courseTitle: string | null
  amountMinor: number
  note: string
  status: InstructorPaymentStatus
  enteredBy: string
  decidedBy: string | null
  decidedAt: string | null
  declineReason: string
  createdAt: string
  /** Whether the signed-in admin may approve or decline it (and, if not, why). */
  canDecide: boolean
  blocked: string | null
}

export type InstructorPayView = {
  superAdmin: boolean
  /** False while the wallet isn't connected: payments can be entered, none approved. */
  walletOn: boolean
  faculty: { id: string; name: string; email: string }[]
  programs: { id: string; title: string }[]
  rows: InstructorPayRow[]
  commission: {
    ownLinkPercent: number
    academySalePercent: number
    minAcademySalePercent: number
    /** Null while it has never been changed (the defaults). */
    updatedAt: string | null
    updatedBy: string | null
  }
}

function personName(u: { firstName?: string | null; lastName?: string | null; email?: string | null } | null | undefined): string {
  return `${u?.firstName ?? ""} ${u?.lastName ?? ""}`.trim() || u?.email || "Unknown"
}

/** "49.5" → 4950; null when it isn't a plain dollar amount. Integer cents, never float maths on the total. */
function dollarsToMinor(value: string): number | null {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim().replace(/[$,\s]/g, ""))
  if (!match) return null
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"))
}

export async function adminGetInstructorPay(): Promise<Result<InstructorPayView>> {
  try {
    await connectDB()
    const admin = await requireAdmin()
    const superAdmin = isSuperAdmin(admin)

    const [payments, faculty, programs, commission] = await Promise.all([
      InstructorPayment.find().sort({ createdAt: -1 }).limit(PAGE_SIZE).lean(),
      User.find({ role: { $in: ["INSTRUCTOR", "ADMIN"] } })
        .select("firstName lastName email")
        .sort({ firstName: 1 })
        .limit(500)
        .lean(),
      Course.find({ kind: { $ne: "marketplace" }, status: { $ne: "archived" } })
        .select("title")
        .sort({ title: 1 })
        .limit(200)
        .lean(),
      MarketplaceCommission.findOne({ key: "academy" }).lean(),
    ])

    const peopleIds = [
      ...new Set(
        payments.flatMap((p) => [p.instructor, p.enteredBy, p.decidedBy]).concat(commission?.updatedBy ?? []).flatMap((id) => (id ? [id.toString()] : []))
      ),
    ]
    const [people, courses] = await Promise.all([
      User.find({ _id: { $in: peopleIds } }).select("firstName lastName email").lean(),
      Course.find({ _id: { $in: payments.flatMap((p) => (p.course ? [p.course] : [])) } }).select("title").lean(),
    ])
    const personOf = new Map(people.map((u) => [u._id.toString(), u]))
    const titleOf = new Map(courses.map((c) => [c._id.toString(), c.title as string]))

    return {
      success: true,
      data: {
        superAdmin,
        walletOn: walletEnabled(),
        faculty: faculty.map((u) => ({ id: u._id.toString(), name: personName(u), email: u.email })),
        programs: programs.map((c) => ({ id: c._id.toString(), title: c.title as string })),
        rows: payments.map((p) => {
          const payee = personOf.get(p.instructor.toString())
          const waiting = p.status === "awaiting_approval"
          const blocked = !waiting
            ? null
            : !superAdmin
              ? "A super admin approves it"
              : p.enteredBy.toString() === admin.id
                ? "Another super admin has to approve a payment you entered"
                : p.instructor.toString() === admin.id
                  ? "Another super admin has to approve your own pay"
                  : null
          return {
            id: p._id.toString(),
            instructor: { id: p.instructor.toString(), name: personName(payee), email: payee?.email ?? "" },
            courseTitle: p.course ? (titleOf.get(p.course.toString()) ?? "Deleted program") : null,
            amountMinor: p.amountMinor,
            note: p.note,
            status: p.status,
            enteredBy: personName(personOf.get(p.enteredBy.toString())),
            decidedBy: p.decidedBy ? personName(personOf.get(p.decidedBy.toString())) : null,
            decidedAt: p.decidedAt ? p.decidedAt.toISOString() : null,
            declineReason: p.declineReason ?? "",
            createdAt: p.createdAt.toISOString(),
            canDecide: waiting && blocked === null,
            blocked,
          }
        }),
        commission: {
          ownLinkPercent: commission?.ownLinkPercent ?? Math.round((1 - DEFAULT_MARKETPLACE_SHARES.ownLink) * 100),
          academySalePercent: commission?.academySalePercent ?? Math.round((1 - DEFAULT_MARKETPLACE_SHARES.academy) * 100),
          minAcademySalePercent: MIN_ACADEMY_SALE_PERCENT,
          updatedAt: commission ? commission.updatedAt.toISOString() : null,
          updatedBy: commission?.updatedBy ? personName(personOf.get(commission.updatedBy.toString())) : null,
        },
      },
    }
  } catch (error) {
    if ((error as Error)?.message !== "Not authorized") console.error("Admin get instructor pay error:", error)
    return { success: false, error: "Couldn't load instructor pay" }
  }
}

const EnterInput = z.object({
  instructorId: z.string().regex(OBJECT_ID, "Choose an instructor"),
  amount: z.string().max(20, "Enter the amount in dollars, like 250 or 250.00"),
  note: z.string().trim().min(3, "Say what this payment is for").max(300, "Keep the note under 300 characters"),
  courseId: z.string().regex(OBJECT_ID, "Program not found").nullable(),
})

/** Any admin enters what an instructor is to be paid. No money moves until a super admin approves it. */
export async function adminEnterInstructorPayment(input: {
  instructorId: string
  amount: string
  note: string
  courseId: string | null
}): Promise<Result<{ id: string }>> {
  try {
    await connectDB()
    const admin = await requireAdmin()
    const parsed = EnterInput.safeParse(input)
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again" }

    const amountMinor = dollarsToMinor(parsed.data.amount)
    if (amountMinor === null) return { success: false, error: "Enter the amount in dollars, like 250 or 250.00" }
    if (amountMinor < 100) return { success: false, error: "The smallest payment is $1.00" }
    if (amountMinor > MAX_PAYMENT_MINOR) {
      return { success: false, error: `One payment can be at most $${(MAX_PAYMENT_MINOR / 100).toLocaleString("en-US")}. Split a larger one.` }
    }
    // Four eyes: no admin enters their own pay.
    if (parsed.data.instructorId === admin.id) return { success: false, error: "Another admin has to enter your own pay" }

    const instructor = await User.findById(parsed.data.instructorId).select("role authUserId firstName lastName email").lean()
    if (!instructor || (instructor.role !== "INSTRUCTOR" && instructor.role !== "ADMIN")) {
      return { success: false, error: "Only approved faculty can be paid here" }
    }
    if (!instructor.authUserId) return { success: false, error: "They have no WorldStreet wallet yet. They need to sign in once first." }

    if (parsed.data.courseId) {
      const course = await Course.findById(parsed.data.courseId).select("kind").lean()
      if (!course || course.kind === "marketplace") return { success: false, error: "Program not found" }
    }

    const id = new Types.ObjectId()
    await InstructorPayment.create({
      _id: id,
      instructor: instructor._id,
      instructorAuthUserId: instructor.authUserId,
      course: parsed.data.courseId,
      amountMinor,
      note: parsed.data.note,
      status: "awaiting_approval",
      enteredBy: admin.id,
      creditReference: `academy_instructor_pay_${id.toString()}`,
    })

    void notifyAdmins({
      type: "payment",
      title: "Instructor payment awaiting approval",
      body: `${personName(admin)} entered $${(amountMinor / 100).toFixed(2)} for ${personName(instructor)}: ${parsed.data.note}`.slice(0, 500),
      href: "/admin/instructor-pay",
    })

    revalidatePath("/admin/instructor-pay")
    return { success: true, data: { id: id.toString() } }
  } catch (error) {
    if ((error as Error)?.message !== "Not authorized") console.error("Admin enter instructor payment error:", error)
    return { success: false, error: "Couldn't save the payment" }
  }
}

const DecideInput = z.object({
  paymentId: z.string().regex(OBJECT_ID, "Payment not found"),
  approve: z.boolean(),
  reason: z.string().trim().max(300, "Keep the reason under 300 characters"),
})

/**
 * A super admin approves (the wallet is credited) or declines an entered
 * payment. Never the admin who entered it, never the payee.
 */
export async function adminDecideInstructorPayment(input: {
  paymentId: string
  approve: boolean
  reason: string
}): Promise<Result<{ status: InstructorPaymentStatus }>> {
  try {
    await connectDB()
    const admin = await requireSuperAdmin()
    const parsed = DecideInput.safeParse(input)
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again" }

    const payment = await InstructorPayment.findById(parsed.data.paymentId).lean()
    if (!payment) return { success: false, error: "Payment not found" }
    if (payment.status !== "awaiting_approval") return { success: false, error: "This payment was already decided" }
    if (payment.enteredBy.toString() === admin.id) {
      return { success: false, error: "Another super admin has to approve a payment you entered" }
    }
    if (payment.instructor.toString() === admin.id) {
      return { success: false, error: "Another super admin has to approve your own pay" }
    }

    const decidedAt = new Date()
    if (!parsed.data.approve) {
      if (parsed.data.reason.length < 3) return { success: false, error: "Say why it is declined" }
      const declined = await InstructorPayment.updateOne(
        { _id: payment._id, status: "awaiting_approval" },
        { $set: { status: "declined", decidedBy: admin.id, decidedAt, declineReason: parsed.data.reason } }
      )
      if (declined.modifiedCount === 0) return { success: false, error: "This payment was already decided" }
      revalidatePath("/admin/instructor-pay")
      return { success: true, data: { status: "declined" } }
    }

    // Fail closed: no wallet, no approval.
    if (!walletEnabled()) return { success: false, error: "The WorldStreet wallet isn't connected, so nothing can be paid yet" }
    const instructor = await User.findById(payment.instructor).select("role").lean()
    if (!instructor || (instructor.role !== "INSTRUCTOR" && instructor.role !== "ADMIN")) {
      return { success: false, error: "They are no longer faculty. Decline this payment." }
    }

    // Claimed before the money moves, as an earning is: of two clicks, one pays.
    const claimed = await InstructorPayment.updateOne(
      { _id: payment._id, status: "awaiting_approval" },
      { $set: { status: "paid", decidedBy: admin.id, decidedAt } }
    )
    if (claimed.modifiedCount === 0) return { success: false, error: "This payment was already decided" }

    try {
      await createWalletCredit(payment.instructorAuthUserId, {
        amountMinor: payment.amountMinor,
        reference: payment.creditReference,
        description: `Academy instructor pay: ${payment.note}`.slice(0, 200),
        metadata: { instructorPaymentId: payment._id.toString(), approvedBy: admin.id, enteredBy: payment.enteredBy.toString() },
      })
    } catch (err) {
      // Not paid, or not known to be: back to waiting. Approving again replays
      // the same reference, which the wallet dedupes, so it can't pay twice.
      await InstructorPayment.updateOne(
        { _id: payment._id, status: "paid", decidedAt },
        { $set: { status: "awaiting_approval", decidedBy: null, decidedAt: null } }
      )
      console.error("[InstructorPay] wallet credit failed:", payment._id.toString(), err)
      return { success: false, error: "The wallet didn't confirm the payment, so it is still waiting. Approve it again: it can't pay twice." }
    }

    void notifyUser(payment.instructor.toString(), {
      type: "payment",
      title: `You've been paid $${(payment.amountMinor / 100).toFixed(2)}`,
      body: `${payment.note}. It is in your WorldStreet wallet.`.slice(0, 500),
      href: "/instructor/earnings",
      courseId: payment.course ? payment.course.toString() : null,
    })

    revalidatePath("/admin/instructor-pay")
    revalidatePath("/instructor/earnings")
    return { success: true, data: { status: "paid" } }
  } catch (error) {
    if ((error as Error)?.message !== "Not authorized") console.error("Admin decide instructor payment error:", error)
    return { success: false, error: "Couldn't save the decision" }
  }
}

const CommissionInput = z.object({
  ownLinkPercent: z.number().int("Use a whole percent").min(0, "Use 0 to 100").max(100, "Use 0 to 100"),
  academySalePercent: z
    .number()
    .int("Use a whole percent")
    .min(MIN_ACADEMY_SALE_PERCENT, `At least ${MIN_ACADEMY_SALE_PERCENT}%: a partner's commission comes out of it`)
    .max(100, "Use 0 to 100"),
})

/** A super admin sets the Academy's commission on marketplace sales. Sales booked from now on use it. */
export async function adminSetMarketplaceCommission(input: {
  ownLinkPercent: number
  academySalePercent: number
}): Promise<Result<{ ownLinkPercent: number; academySalePercent: number }>> {
  try {
    await connectDB()
    const admin = await requireSuperAdmin()
    const parsed = CommissionInput.safeParse(input)
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the percentages and try again" }

    await MarketplaceCommission.updateOne(
      { key: "academy" },
      {
        $set: { ...parsed.data, updatedBy: admin.id },
        $push: { history: { ...parsed.data, by: admin.id, at: new Date() } },
      },
      { upsert: true }
    )

    revalidatePath("/admin/instructor-pay")
    return { success: true, data: parsed.data }
  } catch (error) {
    if ((error as Error)?.message !== "Not authorized") console.error("Admin set marketplace commission error:", error)
    return { success: false, error: "Couldn't save the commission" }
  }
}
