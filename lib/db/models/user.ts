import mongoose, { Schema, Document, Model, Types } from "mongoose"
import type { AdminAuditAction, AdminLevel } from "@/lib/admin-levels"

export type InstructorStatus = "none" | "applied" | "interview" | "approved" | "rejected"
/** Marketplace seller pipeline (owner, 2026-10-05: approved sellers only). Sellers are not faculty — no role change. */
export type SellerStatus = "none" | "applied" | "approved" | "rejected"

export interface IUser extends Document {
  _id: Types.ObjectId
  authUserId: string // Reference to central auth service userId
  /** Additional Clerk ids linked to this account (written by the Go mobile backend — declared here so web writes never drop it). */
  linkedAuthIds: string[]
  email: string
  username: string
  firstName: string
  lastName: string
  bio: string | null
  avatarUrl: string | null
  signatureUrl: string | null
  role: "USER" | "INSTRUCTOR" | "ADMIN"
  /** Instructor application pipeline state — additive field, safe for the Go backend (unmapped bson is ignored there). */
  instructorStatus: InstructorStatus
  /** Rev-share agreement acceptance (post-approval onboarding). */
  instructorAgreement?: { acceptedAt: Date | null; version: string }
  verified: boolean
  walletBalance: number
  hasOnboarded: boolean
  preferredLanguage: string | null
  /** ISO 3166-1 alpha-2 code (lib/countries.ts); null = not shown. Faculty pages now; testimonials reuse it in Phase 6. */
  country: string | null
  /**
   * Who invited this learner — first answer wins (owner meeting 2026-10-03).
   * `text` is what they typed or the code they arrived with; `code`/`userId`
   * are set when it matched someone's referral code. Additive — Go ignores it.
   */
  referredBy: { text: string; at: Date; code?: string | null; userId?: Types.ObjectId | null } | null
  /** This person's own referral code (students and tutors alike), minted on first use. Unique when set. */
  referralCode: string | null
  /** When the one-time welcome email was claimed (D27); null = never. Additive, web-only: Go ignores it. */
  welcomedAt: Date | null
  /** Marketplace seller pipeline; "approved" opens the seller area. */
  sellerStatus: SellerStatus
  /**
   * Admin level (D32, additive). "super" runs the admin team; null is a regular
   * admin (or not an admin). Go keeps treating `role: "ADMIN"` as admin and
   * never writes these (go-patches R14).
   */
  adminLevel: AdminLevel
  /**
   * Faculty admin (Mr Greg, 2026-12-24, additive): the programs whose students
   * and payments this person may see at /dashboard/faculty. Not an admin role:
   * it opens nothing in /admin. Only a super admin sets it. Empty = not one.
   */
  facultyAdminCourses: Types.ObjectId[]
  /** Every grant, revoke, promote and demote. `by: null` is the bootstrap script. */
  adminAudit: {
    action: AdminAuditAction
    fromRole: "USER" | "INSTRUCTOR" | "ADMIN"
    toRole: "USER" | "INSTRUCTOR" | "ADMIN"
    fromLevel: AdminLevel
    toLevel: AdminLevel
    by: Types.ObjectId | null
    at: Date
  }[]
  // For instructors
  instructorProfile?: {
    headline: string | null
    /** Area of specialization (spec §10), distinct from the one-line headline. */
    specialization: string | null
    /** Professional experience (spec §10), ≤ 2,000 chars; seeded from the approved application. */
    experience: string | null
    /** Credentials and achievements (spec §10), ≤ 10 items × 120 chars. */
    credentials: string[]
    /** Admin-curated: featured faculty are listed first on /faculty and the homepage. */
    featured: boolean
    expertise: string[]
    socialLinks: {
      twitter?: string
      linkedin?: string
      website?: string
    }
    totalStudents: number
    totalCourses: number
    totalEarnings: number
    /** acknowledged handbook pages (institutional blueprint §16, D29) */
    handbook?: {
      teachingStandardsAt: Date | null
      curriculumGuidelinesAt: Date | null
      platformTrainingAt: Date | null
    }
    /** WMA Faculty credential, set once by `ensureFacultyCredential`, never rewritten */
    credential?: { id: string; issuedAt: Date } | null
  }
  createdAt: Date
  updatedAt: Date
}

const UserSchema = new Schema<IUser>(
  {
    authUserId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    linkedAuthIds: [{ type: String }],
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    username: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    firstName: {
      type: String,
      required: true,
      trim: true,
      default: "User",
    },
    lastName: {
      type: String,
      required: false,
      trim: true,
      default: "",
    },
    bio: {
      type: String,
      default: null,
    },
    avatarUrl: {
      type: String,
      default: null,
    },
    signatureUrl: {
      type: String,
      default: null,
    },
    role: {
      type: String,
      enum: ["USER", "INSTRUCTOR", "ADMIN"],
      default: "USER",
    },
    instructorStatus: {
      type: String,
      enum: ["none", "applied", "interview", "approved", "rejected"],
      default: "none",
    },
    instructorAgreement: {
      acceptedAt: { type: Date, default: null },
      version: { type: String, default: "" },
    },
    verified: {
      type: Boolean,
      default: false,
    },
    walletBalance: {
      type: Number,
      default: 0,
    },
    hasOnboarded: {
      type: Boolean,
      default: false,
    },
    preferredLanguage: {
      type: String,
      default: null,
    },
    country: {
      type: String,
      default: null,
    },
    referredBy: {
      type: new Schema(
        {
          text: { type: String, required: true, trim: true, maxlength: 80 },
          at: { type: Date, required: true },
          code: { type: String, default: null },
          userId: { type: Schema.Types.ObjectId, ref: "User", default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    referralCode: { type: String, default: null, trim: true, uppercase: true },
    welcomedAt: { type: Date, default: null },
    sellerStatus: {
      type: String,
      enum: ["none", "applied", "approved", "rejected"],
      default: "none",
    },
    adminLevel: { type: String, enum: [null, "super"], default: null },
    facultyAdminCourses: { type: [{ type: Schema.Types.ObjectId, ref: "Course" }], default: [] },
    adminAudit: {
      type: [
      {
        action: { type: String, enum: ["grant", "revoke", "promote", "demote"], required: true },
        fromRole: { type: String, enum: ["USER", "INSTRUCTOR", "ADMIN"], required: true },
        toRole: { type: String, enum: ["USER", "INSTRUCTOR", "ADMIN"], required: true },
        fromLevel: { type: String, enum: [null, "super"], default: null },
        toLevel: { type: String, enum: [null, "super"], default: null },
        by: { type: Schema.Types.ObjectId, ref: "User", default: null },
        at: { type: Date, required: true },
        _id: false,
      },
      ],
      default: undefined,
    },
    instructorProfile: {
      headline: { type: String, default: null },
      specialization: { type: String, default: null },
      experience: { type: String, default: null },
      credentials: [{ type: String }],
      featured: { type: Boolean, default: false },
      expertise: [{ type: String }],
      socialLinks: {
        twitter: String,
        linkedin: String,
        website: String,
      },
      totalStudents: { type: Number, default: 0 },
      totalCourses: { type: Number, default: 0 },
      totalEarnings: { type: Number, default: 0 },
      handbook: {
        teachingStandardsAt: { type: Date, default: null },
        curriculumGuidelinesAt: { type: Date, default: null },
        platformTrainingAt: { type: Date, default: null },
      },
      credential: {
        type: new Schema({ id: { type: String, required: true }, issuedAt: { type: Date, required: true } }, { _id: false }),
        default: null,
      },
    },
  },
  {
    timestamps: true,
  }
)

// Alternate Clerk identities are resolved on every authenticated request
// (see lib/auth/sync.ts) — keep that lookup indexed. Sparse: most users have none.
UserSchema.index({ linkedAuthIds: 1 }, { sparse: true })
// One owner per referral code; most users have none until they open their referrals page.
UserSchema.index(
  { referralCode: 1 },
  { unique: true, partialFilterExpression: { referralCode: { $type: "string" } }, name: "referralCode_unique" }
)
UserSchema.index({ "referredBy.userId": 1 }, { sparse: true })
// One owner per faculty credential. A partial filter, not `sparse`, as on `certificateId`:
// the default `null` must not count as a value.
UserSchema.index(
  { "instructorProfile.credential.id": 1 },
  { unique: true, partialFilterExpression: { "instructorProfile.credential.id": { $type: "string" } }, name: "facultyCredential_unique" }
)

// Virtual for full name
UserSchema.virtual("fullName").get(function () {
  return `${this.firstName} ${this.lastName}`
})

// Ensure virtuals are included in JSON
UserSchema.set("toJSON", { virtuals: true })
UserSchema.set("toObject", { virtuals: true })

export const User: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>("User", UserSchema)
