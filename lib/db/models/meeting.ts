import mongoose, { Schema, Document, Types } from "mongoose"

export type MeetingStatus = "scheduled" | "waiting" | "active" | "ended"

export interface IMeetingParticipant {
  userId: Types.ObjectId
  role: "host" | "co-host" | "participant" | "guest"
  joinedAt?: Date
  leftAt?: Date
  status: "pending" | "admitted" | "declined" | "left" | "kicked"
}

export interface IMeetingInvite {
  userId: Types.ObjectId
  email: string
  status: "pending" | "sent" | "joined"
  sentAt?: Date
}

export interface IMeeting extends Document {
  _id: Types.ObjectId
  title: string
  description?: string
  hostId: Types.ObjectId
  status: MeetingStatus
  meetingId: string // Dyte/RTK meeting ID
  hostToken: string // Host's RTK auth token
  participants: IMeetingParticipant[]
  /** If created from a course, links to course for thumbnail/notifications */
  courseId?: Types.ObjectId
  /** Set when this meeting is an instructor-application interview. */
  applicationId?: Types.ObjectId
  /** Set when this meeting is an Executive mentorship session (private; joinMeeting gates it). */
  mentorshipSessionId?: Types.ObjectId
  /** Scheduled-meeting reminder ledger (cron marks what it already sent). */
  reminders?: { h24SentAt?: Date | null; h1SentAt?: Date | null }
  /**
   * Course classes: when "<course> is live now" went to the class's students.
   * Claimed with a filtered update before sending, so a host rejoining never
   * re-notifies. Null/missing = not announced yet.
   */
  liveNotifiedAt?: Date | null
  /** Last time the host pressed "Mute everyone"; clients in the room poll it while the realtime bus is down. */
  mutedAllAt?: Date | null
  courseThumbnailUrl?: string
  /** Email invites sent for this meeting */
  invites: IMeetingInvite[]
  settings: {
    allowScreenShare: boolean
    muteOnEntry: boolean
    requireApproval: boolean
    guestAccess: boolean
    maxParticipants: number
  }
  scheduledAt?: Date
  startedAt?: Date
  endedAt?: Date
  createdAt: Date
  updatedAt: Date
}

const MeetingParticipantSchema = new Schema<IMeetingParticipant>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    role: { type: String, enum: ["host", "co-host", "participant", "guest"], default: "participant" },
    joinedAt: { type: Date },
    leftAt: { type: Date },
    status: { type: String, enum: ["pending", "admitted", "declined", "left", "kicked"], default: "pending" },
  },
  { _id: false }
)

const MeetingInviteSchema = new Schema<IMeetingInvite>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    email: { type: String, required: true },
    status: { type: String, enum: ["pending", "sent", "joined"], default: "pending" },
    sentAt: { type: Date },
  },
  { _id: false }
)

const MeetingSchema = new Schema<IMeeting>(
  {
    title: { type: String, required: true },
    description: { type: String },
    hostId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ["scheduled", "waiting", "active", "ended"], default: "waiting" },
    meetingId: { type: String, required: true },
    hostToken: { type: String, required: true },
    participants: [MeetingParticipantSchema],
    courseId: { type: Schema.Types.ObjectId, ref: "Course" },
    applicationId: { type: Schema.Types.ObjectId, ref: "InstructorApplication" },
    mentorshipSessionId: { type: Schema.Types.ObjectId, ref: "MentorshipSession" },
    reminders: {
      h24SentAt: { type: Date, default: null },
      h1SentAt: { type: Date, default: null },
    },
    liveNotifiedAt: { type: Date, default: null },
    mutedAllAt: { type: Date, default: null },
    courseThumbnailUrl: { type: String },
    invites: [MeetingInviteSchema],
    settings: {
      allowScreenShare: { type: Boolean, default: true },
      muteOnEntry: { type: Boolean, default: true },
      requireApproval: { type: Boolean, default: true },
      guestAccess: { type: Boolean, default: true },
      maxParticipants: { type: Number, default: 50 },
    },
    scheduledAt: { type: Date },
    startedAt: { type: Date },
    endedAt: { type: Date },
  },
  /* 2026-12-21: no version key. With it, saving a change to one person's row ("left", "admitted",
     a stage role) failed with a VersionError whenever someone else joined between the read and the
     save: "Couldn't connect to the class" for a learner coming back while others were still arriving.
     Rows are only ever appended to a loaded meeting, so a row's position cannot move under a save. */
  { timestamps: true, versionKey: false }
)

MeetingSchema.index({ hostId: 1, status: 1 })
MeetingSchema.index({ status: 1, createdAt: -1 })

// In development, delete cached model to pick up schema changes
if (process.env.NODE_ENV === "development" && mongoose.models.Meeting) {
  delete mongoose.models.Meeting
}

export const Meeting =
  (mongoose.models.Meeting as mongoose.Model<IMeeting>) ||
  mongoose.model<IMeeting>("Meeting", MeetingSchema)
