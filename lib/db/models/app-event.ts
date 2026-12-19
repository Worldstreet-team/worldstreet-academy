import mongoose, { Schema, Document, Model, Types } from "mongoose"

/**
 * The platform event log: errors, warnings and key happenings, written by
 * `recordEvent` (lib/events.ts) and read on /admin/events. Rows delete
 * themselves after 30 days.
 */

export type AppEventLevel = "error" | "warn" | "info"

export interface IAppEvent extends Document {
  _id: Types.ObjectId
  level: AppEventLevel
  /** Which part of the platform: "email", "live", "payments", "client", "server"… */
  area: string
  /** Short machine name in dot.case, for example "email.send_failed". */
  event: string
  message: string
  user: Types.ObjectId | null
  path: string | null
  /** Next's error digest: the "Ref" a person sees on the error screen. */
  digest: string | null
  meta: Record<string, unknown>
  createdAt: Date
}

const AppEventSchema = new Schema<IAppEvent>(
  {
    level: { type: String, enum: ["error", "warn", "info"], required: true },
    area: { type: String, required: true },
    event: { type: String, required: true },
    message: { type: String, required: true },
    user: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    path: { type: String, default: null },
    digest: { type: String, default: null, index: true },
    meta: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
)

AppEventSchema.index({ createdAt: -1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 })
AppEventSchema.index({ level: 1, createdAt: -1 })
AppEventSchema.index({ area: 1, createdAt: -1 })

export const AppEvent: Model<IAppEvent> =
  mongoose.models.AppEvent || mongoose.model<IAppEvent>("AppEvent", AppEventSchema)
