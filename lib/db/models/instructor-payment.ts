import mongoose, { Schema, Document, Model, Types } from "mongoose"

/**
 * A payment the Academy makes to one of its instructors (team, 2026-12-13:
 * "we have a different bargain with each of them… we should be able to input
 * what to pay them, not automatically"). An admin enters the amount; a super
 * admin who is neither that admin nor the payee approves it, and only then is
 * the instructor's central WorldStreet wallet credited (idempotent on
 * `creditReference`). Nothing here is derived from sales. Web-only collection:
 * invisible to the Go API. Written only by lib/actions/admin-instructor-pay.ts.
 */
export type InstructorPaymentStatus = "awaiting_approval" | "paid" | "declined"

export interface IInstructorPayment extends Document {
  _id: Types.ObjectId
  instructor: Types.ObjectId
  /** The wallet subject the credit goes to, fixed when the payment is entered. */
  instructorAuthUserId: string
  /** The program it is for, when it is for one. */
  course: Types.ObjectId | null
  /** Integer US cents. */
  amountMinor: number
  currency: string
  /** What it pays for ("November classes, Forex Mastery"). Shown to the instructor. */
  note: string
  status: InstructorPaymentStatus
  enteredBy: Types.ObjectId
  decidedBy: Types.ObjectId | null
  decidedAt: Date | null
  declineReason: string
  /** Deterministic wallet credit reference: a retried approval can never pay twice. */
  creditReference: string
  createdAt: Date
  updatedAt: Date
}

const InstructorPaymentSchema = new Schema<IInstructorPayment>(
  {
    instructor: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    instructorAuthUserId: { type: String, required: true },
    course: { type: Schema.Types.ObjectId, ref: "Course", default: null },
    amountMinor: { type: Number, required: true, min: 1 },
    currency: { type: String, default: "USD" },
    note: { type: String, required: true, maxlength: 300 },
    status: { type: String, enum: ["awaiting_approval", "paid", "declined"], default: "awaiting_approval", index: true },
    enteredBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    decidedAt: { type: Date, default: null },
    declineReason: { type: String, default: "", maxlength: 300 },
    creditReference: { type: String, required: true, unique: true },
  },
  { timestamps: true }
)

export const InstructorPayment: Model<IInstructorPayment> =
  mongoose.models.InstructorPayment || mongoose.model<IInstructorPayment>("InstructorPayment", InstructorPaymentSchema)
