"use server"

import { Types } from "mongoose"
import connectDB from "@/lib/db"
import { Meeting, MentorshipSession, User, Course, Enrollment, type IMeeting, type IMeetingInvite, type IMeetingParticipant, type MeetingStatus } from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth"
import { createMeeting as createRTKMeeting, addParticipant, closeRoom } from "@/lib/realtime"
import { emitEvent, emitEventToMany, type MeetingEventPayload, type RoomRelay } from "@/lib/call-events"
import { sendMeetingNotificationEmail, sendMeetingInviteEmail } from "@/lib/email"
import { getCourseAccess } from "@/lib/course-access"
import { basicClassEnded } from "@/lib/cohort-calendar"
import { entitlementsFor, includesMentorship } from "@/lib/entitlements"
import { HOST_EARLY_START_MS } from "@/lib/class-schedule"
import { announceClassLive } from "@/lib/class-live"
import { openAttendance, closeAttendance, closeAllAttendance } from "@/lib/attendance"
import { teachesCourse, teachingFilter } from "@/lib/teaching"
import { recordEvent } from "@/lib/events"
import { appUrl } from "@/lib/app-url"

// ── Helpers ──

/** Parallelize DB connection + auth — saves ~30-80ms per action */
async function initAction() {
  const [, currentUser] = await Promise.all([connectDB(), getCurrentUser()])
  return currentUser
}

/**
 * A course class's host must still teach its course (lib/teaching.ts): a
 * removed or demoted faculty member can't open, start or invite to it.
 * Admins, interviews and mentorship rooms pass.
 */
async function hostTeachesClass(
  meeting: { courseId?: Types.ObjectId | null; mentorshipSessionId?: Types.ObjectId | null },
  user: { id: string; role: string }
): Promise<boolean> {
  if (!meeting.courseId || meeting.mentorshipSessionId || user.role === "ADMIN") return true
  return Boolean(await Course.exists({ _id: meeting.courseId, ...teachingFilter(user) }))
}

/**
 * Who may be in a course class (joinMeeting and getMeetingDetails both use it, so a
 * learner who can't join can't get a fresh room token either): admins, direct invitees,
 * the course's teaching faculty (as staff, never through a plan), and students whose
 * package includes live classes. A class link is not a way into paid content.
 * Returns the refusal, or null when the caller may be in the class.
 */
async function liveClassRefusal(
  meeting: { courseId?: Types.ObjectId | null; invites?: IMeeting["invites"] },
  user: { id: string; role: string }
): Promise<string | null> {
  if (!meeting.courseId || user.role === "ADMIN") return null
  const invited = (meeting.invites ?? []).some((inv) => inv.userId?.toString() === user.id)
  if (invited || (await teachesCourse(user, meeting.courseId.toString()))) return null
  const access = await getCourseAccess(user.id, meeting.courseId.toString())
  if (!access) return "This live class is for students enrolled in the course"
  if (!access.entitlements.liveClasses) return "Live classes aren't included in your plan"
  // 2026-12-15 (Academy team): the Basic class runs five weeks; after that a
  // Basic learner upgrades to keep joining. Classes stay shared, not split by plan.
  if (access.packageKey === "basic" && (await basicClassEnded(access.enrollmentId))) {
    return "Your Basic class has ended. Upgrade to Standard to keep joining live classes."
  }
  return null
}

/**
 * Ids arrive from the browser untyped: an object such as {"$gte": "<id>"} would
 * otherwise reach `findById` as an operator and match some other meeting.
 */
const OBJECT_ID = /^[a-f0-9]{24}$/
function isId(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value)
}

/** Meeting titles are emailed and shown everywhere; the scheduler's own limit. */
const MAX_TITLE_LENGTH = 150

/** Descriptions are stored with the meeting; a browser-sent essay is cut to this. */
const MAX_DESCRIPTION_LENGTH = 1000

/** Placeholder addresses minted for mobile sign-ups never get mail (the reminders cron's rule). */
function mailable(email: string | null | undefined): email is string {
  return typeof email === "string" && email !== "" && !email.endsWith("@users.noemail")
}

/** Fire-and-forget: schedule DB write without blocking the response */
function backgroundSave(promise: Promise<unknown>) {
  promise.catch((err) => console.error("[Meeting] Background save failed:", err))
}

/**
 * Who hears an in-room event (chat, poll, vote, reaction, hand): the host and
 * every admitted participant, minus the sender. null when the sender is
 * neither: only people in the room speak into it, and the server, never a
 * client-sent list, picks the audience.
 */
async function roomAudience(meetingId: string, senderId: string): Promise<string[] | null> {
  if (!isId(meetingId)) return null
  const meeting = await Meeting.findById(meetingId).select("participants.userId participants.status hostId").lean()
  if (!meeting) return null
  const hostId = meeting.hostId.toString()
  const admitted = meeting.participants.filter((p) => p.status === "admitted").map((p) => p.userId.toString())
  if (senderId !== hostId && !admitted.includes(senderId)) return null
  return [...new Set([hostId, ...admitted])].filter((id) => id !== senderId)
}

/** The meeting when the caller hosts it and `targetId` is admitted to it — for host-only controls. */
async function hostedRoomWith(meetingId: string, hostId: string, targetId: string) {
  if (!isId(meetingId)) return null
  const meeting = await Meeting.findById(meetingId).select("participants.userId participants.status hostId").lean()
  if (!meeting || meeting.hostId.toString() !== hostId) return null
  return meeting.participants.some((p) => p.userId.toString() === targetId && p.status === "admitted") ? meeting : null
}

/**
 * 2026-12-21: with the realtime service down, chat, hands, reactions, polls and stage requests
 * reported success and reached nobody. An event the service did not deliver goes back to the sender
 * as `relay`, and the sender's browser passes it to the room (rtkClient.relay).
 */
async function sendOrRelay(to: string[] | string, event: MeetingEventPayload): Promise<RoomRelay | undefined> {
  if (Array.isArray(to)) return (await emitEventToMany(to, event)) ? undefined : event
  return (await emitEvent(to, event)) ? undefined : { ...event, to }
}

// ── Types ──

export type MeetingRole = "host" | "co-host" | "participant" | "guest"

export type MeetingSettings = {
  allowScreenShare: boolean
  muteOnEntry: boolean
  requireApproval: boolean
  guestAccess: boolean
  maxParticipants: number
}

export type MeetingWithDetails = {
  id: string
  title: string
  description?: string
  hostId: string
  hostName: string
  hostAvatar: string | null
  status: MeetingStatus
  meetingId: string
  participantCount: number
  maxParticipants: number
  settings: MeetingSettings
  createdAt: string
  startedAt?: string
  /** Scheduled classes and interviews: when it's due to start (ISO). */
  scheduledAt?: string
  courseId?: string
  courseThumbnailUrl?: string
  /** First few admitted participant avatars for sidebar display */
  participantAvatars?: Array<{ name: string; avatar: string | null }>
}

/** Converts a Mongoose settings subdocument to a plain object */
function serializeSettings(s: IMeeting["settings"]): MeetingSettings {
  return {
    allowScreenShare: !!s.allowScreenShare,
    muteOnEntry: !!s.muteOnEntry,
    requireApproval: !!s.requireApproval,
    guestAccess: s.guestAccess !== false,
    maxParticipants: s.maxParticipants ?? 50,
  }
}

export type MeetingParticipantDetails = {
  userId: string
  name: string
  avatar: string | null
  role: MeetingRole
  status: "pending" | "admitted" | "declined" | "left" | "kicked"
  joinedAt?: string
}

// ── Create a new meeting ──

export async function createMeeting(
  title: string,
  description?: string
): Promise<{
  success: boolean
  meeting?: MeetingWithDetails
  authToken?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    // Ad-hoc rooms are a staff tool (the meetings pages only offer them to
    // non-learners): a learner's room could invite, and search the email of,
    // any account.
    if (currentUser.role !== "INSTRUCTOR" && currentUser.role !== "ADMIN") {
      return { success: false, error: "Only faculty can start a meeting" }
    }
    if (typeof title !== "string" || !title.trim() || title.trim().length > MAX_TITLE_LENGTH) {
      return { success: false, error: "Give the meeting a title under 150 characters" }
    }
    title = title.trim()
    description = typeof description === "string" ? description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : undefined

    // Create RTK meeting room — sequential (addParticipant needs meetingId)
    const rtkMeetingId = await createRTKMeeting(`Meeting: ${title}`)
    const hostParticipant = await addParticipant(rtkMeetingId, {
      name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      customParticipantId: currentUser.id,
      presetName: "group_call_host",
    })

    // Create meeting record
    const meeting = await Meeting.create({
      title,
      description,
      hostId: new Types.ObjectId(currentUser.id),
      status: "active",
      meetingId: rtkMeetingId,
      hostToken: hostParticipant.authToken,
      startedAt: new Date(),
      participants: [
        {
          userId: new Types.ObjectId(currentUser.id),
          role: "host",
          status: "admitted",
          joinedAt: new Date(),
        },
      ],
      settings: {
        allowScreenShare: true,
        muteOnEntry: true,
        requireApproval: true,
        guestAccess: true,
        maxParticipants: 50,
      },
    })

    return {
      success: true,
      authToken: hostParticipant.authToken,
      meeting: {
        id: meeting._id.toString(),
        title: meeting.title,
        description: meeting.description,
        hostId: currentUser.id,
        hostName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        hostAvatar: currentUser.avatarUrl,
        status: meeting.status,
        meetingId: rtkMeetingId,
        participantCount: 1,
        maxParticipants: 50,
        settings: serializeSettings(meeting.settings),
        createdAt: meeting.createdAt.toISOString(),
        startedAt: meeting.startedAt?.toISOString(),
      },
    }
  } catch (error) {
    console.error("Error creating meeting:", error)
    return { success: false, error: "Failed to create meeting" }
  }
}

/**
 * Mentorship sessions are private: only the confirmed session's student (or an
 * admin) gets in, and only while their package still includes mentorship.
 * Returns the refusal, or null when the caller may enter. Callers let the host through first.
 */
async function mentorshipSessionRefusal(
  sessionId: Types.ObjectId,
  user: { id: string; role: string }
): Promise<string | null> {
  if (user.role === "ADMIN") return null
  const session = await MentorshipSession.findById(sessionId).select("student course status").lean()
  if (!session || session.status !== "confirmed" || session.student.toString() !== user.id) {
    return "This mentorship session is private"
  }
  const access = await getCourseAccess(user.id, session.course.toString())
  if (!access || !includesMentorship(access.course, access)) {
    return "Private mentorship isn't included in your plan"
  }
  return null
}

// ── Join a meeting (request to join) ──

export async function joinMeeting(meetingId: string): Promise<{
  success: boolean
  authToken?: string
  meeting?: MeetingWithDetails
  role?: MeetingRole
  requiresApproval?: boolean
  error?: string
  /** Sent with the not-started refusal so the client can show the start time in the viewer's timezone. */
  startsAt?: string
  /** The failure is ours or passing (a server error, a session being renewed), not a refusal: trying again can work. */
  retry?: boolean
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized", retry: true }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }

    if (meeting.status === "ended") return { success: false, error: "Meeting has ended" }

    // Host already has access — use currentUser directly (skip DB lookup)
    if (meeting.hostId.toString() === currentUser.id) {
      if (!(await hostTeachesClass(meeting, currentUser))) {
        return { success: false, error: "You no longer teach this course" }
      }
      // A scheduled course class or mentorship session can't be started more than
      // HOST_EARLY_START_MS ahead — a reminder tap a day early must not open the
      // room. Interviews keep starting whenever the host joins. The refusal text
      // stays class-worded: the instructor page matches it exactly.
      if (
        (meeting.courseId || meeting.mentorshipSessionId) &&
        meeting.status === "scheduled" &&
        meeting.scheduledAt &&
        meeting.scheduledAt.getTime() - Date.now() > HOST_EARLY_START_MS
      ) {
        return {
          success: false,
          error: "This class is scheduled for later",
          startsAt: meeting.scheduledAt.toISOString(),
        }
      }
      // 2026-12-13: a host who chose "Leave" (class stays live) is back in the room.
      const hostRow = meeting.participants.find((p) => p.userId.toString() === currentUser.id)
      if (hostRow?.status === "left" && meeting.status === "active") {
        hostRow.status = "admitted"
        hostRow.leftAt = undefined
        await meeting.save()
      }
      // A scheduled meeting (e.g. an interview) goes live the moment the host
      // joins — no separate "start" step needed from the meetings page.
      if (meeting.status === "scheduled") {
        // A filtered write: a cancel that landed a moment ago wins, and a double click can't re-stamp startedAt.
        await Meeting.updateOne({ _id: meeting._id, status: "scheduled" }, { $set: { status: "active", startedAt: new Date() } })
        const current = await Meeting.findById(meeting._id).select("status startedAt").lean()
        if (!current || current.status === "ended") return { success: false, error: "Meeting has ended" }
        meeting.status = "active"
        meeting.startedAt = current.startedAt ?? undefined
        // A course class going live tells its students (bell + Ably + email).
        // announceClassLive claims Meeting.liveNotifiedAt first, so a host
        // rejoining never re-notifies, and it skips mentorship sessions.
        if (meeting.courseId && !meeting.mentorshipSessionId) {
          backgroundSave(announceClassLive(meeting._id.toString(), { email: true }))
        }
      }
      return {
        success: true,
        authToken: meeting.hostToken,
        role: "host",
        meeting: {
          id: meeting._id.toString(),
          title: meeting.title,
          description: meeting.description,
          hostId: currentUser.id,
          hostName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
          hostAvatar: currentUser.avatarUrl,
          status: meeting.status,
          meetingId: meeting.meetingId,
          participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
          maxParticipants: meeting.settings.maxParticipants,
          settings: serializeSettings(meeting.settings),
          createdAt: meeting.createdAt.toISOString(),
          startedAt: meeting.startedAt?.toISOString(),
        },
      }
    }

    const classRefusal = await liveClassRefusal(meeting, currentUser)
    if (classRefusal) return { success: false, error: classRefusal }

    // Mentorship sessions are private (mentorshipSessionRefusal).
    if (meeting.mentorshipSessionId) {
      const refusal = await mentorshipSessionRefusal(meeting.mentorshipSessionId, currentUser)
      if (refusal) return { success: false, error: refusal }
    }

    // A class that hasn't started: only the host's join (above) starts it, so
    // nobody else sits in an unstarted room. Runs after the package gate, so a
    // student without live classes hears that first. Interviews (no courseId)
    // keep their waiting room; mentorship sessions follow the class rule.
    if ((meeting.courseId || meeting.mentorshipSessionId) && meeting.status === "scheduled") {
      return {
        success: false,
        error: meeting.courseId ? "This class hasn't started yet" : "This session hasn't started yet",
        startsAt: meeting.scheduledAt?.toISOString(),
      }
    }

    const userId = new Types.ObjectId(currentUser.id)
    const existingP = meeting.participants.find(
      (p) => p.userId.toString() === currentUser.id
    )

    // Check if user was kicked from this meeting — they cannot rejoin
    if (existingP?.status === "kicked") {
      return { success: false, error: "You have been removed from this meeting and cannot rejoin" }
    }

    // User left previously — re-admit them
    if (existingP?.status === "left") {
      existingP.status = "admitted"
      existingP.joinedAt = new Date()
      existingP.leftAt = undefined

      const admittedIds = meeting.participants
        .filter((p) => p.status === "admitted" && p.userId.toString() !== currentUser.id)
        .map((p) => p.userId.toString())
      const rejoinEvent: MeetingEventPayload = {
        type: "meeting:participant-joined",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId: currentUser.id,
        userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        userAvatar: currentUser.avatarUrl,
        role: existingP.role,
      }
      const [, participant, host] = await Promise.all([
        meeting.save(),
        addParticipant(meeting.meetingId, {
          name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
          customParticipantId: currentUser.id,
          presetName: "group_call_participant",
        }),
        User.findById(meeting.hostId).select("firstName lastName avatarUrl").lean(),
        admittedIds.length > 0 ? emitEventToMany([...admittedIds, meeting.hostId.toString()], rejoinEvent) : Promise.resolve(),
        openAttendance(meeting, currentUser.id),
      ])

      return {
        success: true,
        authToken: participant.authToken,
        role: (existingP.role as MeetingRole) || "participant",
        meeting: {
          id: meeting._id.toString(),
          title: meeting.title,
          description: meeting.description,
          hostId: meeting.hostId.toString(),
          hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Host",
          hostAvatar: host?.avatarUrl || null,
          status: meeting.status,
          meetingId: meeting.meetingId,
          participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
          maxParticipants: meeting.settings.maxParticipants,
          settings: serializeSettings(meeting.settings),
          createdAt: meeting.createdAt.toISOString(),
          startedAt: meeting.startedAt?.toISOString(),
        },
      }
    }

    // Already admitted — parallelize RTK token + host lookup + notify old sessions
    if (existingP?.status === "admitted") {
      const sessionReplacedEvent: MeetingEventPayload = {
        type: "meeting:session-replaced",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId: currentUser.id,
        userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        userAvatar: currentUser.avatarUrl,
      }
      const [participant, host] = await Promise.all([
        addParticipant(meeting.meetingId, {
          name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
          customParticipantId: currentUser.id,
          presetName: "group_call_participant",
        }),
        User.findById(meeting.hostId).select("firstName lastName avatarUrl").lean(),
        // Tell the user's other sessions this session is being replaced
        emitEvent(currentUser.id, sessionReplacedEvent),
        openAttendance(meeting, currentUser.id),
      ])

      return {
        success: true,
        authToken: participant.authToken,
        role: (existingP.role as MeetingRole) || "participant",
        meeting: {
          id: meeting._id.toString(),
          title: meeting.title,
          description: meeting.description,
          hostId: meeting.hostId.toString(),
          hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Host",
          hostAvatar: host?.avatarUrl || null,
          status: meeting.status,
          meetingId: meeting.meetingId,
          participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
          maxParticipants: meeting.settings.maxParticipants,
          settings: serializeSettings(meeting.settings),
          createdAt: meeting.createdAt.toISOString(),
          startedAt: meeting.startedAt?.toISOString(),
        },
      }
    }

    // Already pending
    if (existingP?.status === "pending") {
      return { success: true, requiresApproval: true, meeting: { id: meeting._id.toString(), title: meeting.title, hostId: meeting.hostId.toString(), hostName: "", hostAvatar: null, status: meeting.status, meetingId: meeting.meetingId, participantCount: 0, maxParticipants: meeting.settings.maxParticipants, settings: serializeSettings(meeting.settings), createdAt: meeting.createdAt.toISOString() } }
    }

    // 2026-12-13: a room with no course (a quick meeting, an interview) is invite-only.
    // Its link used to admit any signed-in account as a guest, so one forwarded link
    // filled a class with strangers. Faculty, admins and the host's invitees get in;
    // people already in the room (handled above) are not thrown out.
    if (
      !meeting.courseId &&
      !meeting.mentorshipSessionId &&
      currentUser.role !== "ADMIN" &&
      currentUser.role !== "INSTRUCTOR" &&
      !(meeting.invites ?? []).some((inv) => inv.userId?.toString() === currentUser.id)
    ) {
      return { success: false, error: "This meeting is invite-only. Ask the host to invite you by email." }
    }

    // Add as new participant
    // Determine join mode: guest auto-admit, pending approval, or direct participant
    // Session rooms store requireApproval + guestAccess false so code without the privacy
    // gate holds strangers for approval. Here the gate above has already let this caller
    // through (the session's student or an admin), so they skip both approval branches and
    // join as a participant — a guest can't unmute or turn on video, which a 1-on-1 needs.
    const requiresApproval = meeting.settings.requireApproval && !meeting.mentorshipSessionId
    const guestAccess = meeting.settings.guestAccess !== false

    if (requiresApproval && guestAccess) {
      // Auto-admit as guest — no waiting room
      meeting.participants.push({
        userId,
        role: "guest",
        status: "admitted",
        joinedAt: new Date(),
      } as IMeetingParticipant)

      // Parallelize save, RTK token, host lookup, and broadcast
      const admittedIds = meeting.participants
        .filter((p) => p.status === "admitted" && p.userId.toString() !== currentUser.id)
        .map((p) => p.userId.toString())
      const joinedEvent: MeetingEventPayload = {
        type: "meeting:participant-joined",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId: currentUser.id,
        userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        userAvatar: currentUser.avatarUrl,
        role: "guest",
      }
      const [, participant, host] = await Promise.all([
        meeting.save(),
        addParticipant(meeting.meetingId, {
          name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
          customParticipantId: currentUser.id,
          presetName: "group_call_participant",
        }),
        User.findById(meeting.hostId).select("firstName lastName avatarUrl").lean(),
        admittedIds.length > 0 ? emitEventToMany(admittedIds, joinedEvent) : Promise.resolve(),
        openAttendance(meeting, currentUser.id),
      ])

      return {
        success: true,
        authToken: participant.authToken,
        role: "guest" as MeetingRole,
        meeting: {
          id: meeting._id.toString(),
          title: meeting.title,
          description: meeting.description,
          hostId: meeting.hostId.toString(),
          hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Host",
          hostAvatar: host?.avatarUrl || null,
          status: meeting.status,
          meetingId: meeting.meetingId,
          participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
          maxParticipants: meeting.settings.maxParticipants,
          settings: serializeSettings(meeting.settings),
          createdAt: meeting.createdAt.toISOString(),
          startedAt: meeting.startedAt?.toISOString(),
        },
      }
    }

    if (requiresApproval && !guestAccess) {
      // Traditional approval flow
      const existingPending = meeting.participants.find(
        (p) => p.userId.toString() === currentUser.id && p.status === "pending"
      )
      if (!existingPending) {
        meeting.participants.push({
          userId,
          role: "participant",
          status: "pending",
        } as IMeetingParticipant)
      }
      const eventPayload: MeetingEventPayload = {
        type: "meeting:join-request",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId: currentUser.id,
        userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        userAvatar: currentUser.avatarUrl,
      }
      await Promise.all([
        meeting.save(),
        emitEvent(meeting.hostId.toString(), eventPayload),
      ])

      return { success: true, requiresApproval: true, meeting: { id: meeting._id.toString(), title: meeting.title, hostId: meeting.hostId.toString(), hostName: "", hostAvatar: null, status: meeting.status, meetingId: meeting.meetingId, participantCount: 0, maxParticipants: meeting.settings.maxParticipants, settings: serializeSettings(meeting.settings), createdAt: meeting.createdAt.toISOString() } }
    }

    // Auto-admit as participant — parallelize save, RTK token, host lookup, and broadcast
    meeting.participants.push({
      userId,
      role: "participant",
      status: "admitted",
      joinedAt: new Date(),
    } as IMeetingParticipant)

    // Collect other admitted participant IDs for broadcast BEFORE saving
    const otherAdmittedIds = meeting.participants
      .filter((p) => p.status === "admitted" && p.userId.toString() !== currentUser.id)
      .map((p) => p.userId.toString())
    const joinedEvent: MeetingEventPayload = {
      type: "meeting:participant-joined",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      role: "participant",
    }

    const [, participant, host] = await Promise.all([
      meeting.save(),
      addParticipant(meeting.meetingId, {
        name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        customParticipantId: currentUser.id,
        presetName: "group_call_participant",
      }),
      User.findById(meeting.hostId).select("firstName lastName avatarUrl").lean(),
      otherAdmittedIds.length > 0 ? emitEventToMany(otherAdmittedIds, joinedEvent) : Promise.resolve(),
      openAttendance(meeting, currentUser.id),
    ])

    return {
      success: true,
      authToken: participant.authToken,
      role: "participant" as MeetingRole,
      meeting: {
        id: meeting._id.toString(),
        title: meeting.title,
        description: meeting.description,
        hostId: meeting.hostId.toString(),
        hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Host",
        hostAvatar: host?.avatarUrl || null,
        status: meeting.status,
        meetingId: meeting.meetingId,
        participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
        maxParticipants: meeting.settings.maxParticipants,
        settings: serializeSettings(meeting.settings),
        createdAt: meeting.createdAt.toISOString(),
        startedAt: meeting.startedAt?.toISOString(),
      },
    }
  } catch (error) {
    console.error("Error joining meeting:", error)
    // return { success: false, error: "Failed to join meeting" } — 2026-11-12: plainer, and says what to do
    return { success: false, error: "Couldn't connect to the class. Try again in a moment.", retry: true }
  }
}

// ── Admit a participant ──

export async function admitParticipant(
  meetingId: string,
  userId: string
): Promise<{ success: boolean; authToken?: string; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(userId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only host can admit participants" }
    }
    if (!(await hostTeachesClass(meeting, currentUser))) return { success: false, error: "You no longer teach this course" }

    const participant = meeting.participants.find(
      (p) => p.userId.toString() === userId
    )
    if (!participant) return { success: false, error: "Participant not found" }
    // An ended room mints no tokens, and a removed participant stays out (joinMeeting's rules).
    if (meeting.status === "ended") return { success: false, error: "Meeting has ended" }
    if (participant.status === "kicked") return { success: false, error: "This person was removed from the meeting" }

    participant.status = "admitted"
    participant.role = "participant"
    participant.joinedAt = new Date()

    // 2026-11-12: the user is read first so RealtimeKit shows their name on their tile —
    // every admitted person appeared to everyone as "Participant".
    // // Parallelize ALL independent operations: DB save, user lookup, AND RTK token generation
    // const [, user, rtkParticipant] = await Promise.all([
    //   meeting.save(),
    //   User.findById(userId).select("firstName lastName avatarUrl").lean(),
    //   addParticipant(meeting.meetingId, {
    //     name: "Participant", // placeholder — RTK only needs a display name
    //     customParticipantId: userId,
    //     presetName: "group_call_participant",
    //   }),
    //   openAttendance(meeting, userId),
    // ])
    const user = await User.findById(userId).select("firstName lastName avatarUrl").lean()
    const participantName = user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() : "Participant"
    const [, rtkParticipant] = await Promise.all([
      meeting.save(),
      addParticipant(meeting.meetingId, {
        name: participantName || "Participant",
        customParticipantId: userId,
        presetName: "group_call_participant",
      }),
      openAttendance(meeting, userId),
    ])

    // const participantName = user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() : "Participant"

    // Notify the admitted participant
    const admittedPayload: MeetingEventPayload = {
      type: "meeting:admitted",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      authToken: rtkParticipant.authToken,
    }

    // Broadcast participant-joined to all OTHER admitted participants
    const joinedPayload: MeetingEventPayload = {
      type: "meeting:participant-joined",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId,
      userName: participantName,
      userAvatar: user?.avatarUrl || null,
      role: "participant",
    }
    const otherAdmitted = meeting.participants
      .filter((p) => p.status === "admitted" && p.userId.toString() !== userId)
      .map((p) => p.userId.toString())

    // Fire-and-forget broadcasts — don't block the response
    const broadcastPromise = Promise.all([
      emitEvent(userId, admittedPayload),
      otherAdmitted.length > 0 ? emitEventToMany(otherAdmitted, joinedPayload) : Promise.resolve(),
    ])
    backgroundSave(broadcastPromise)

    return { success: true, authToken: rtkParticipant.authToken }
  } catch (error) {
    console.error("Error admitting participant:", error)
    return { success: false, error: "Failed to admit participant" }
  }
}

// ── Decline a participant ──

export async function declineParticipant(
  meetingId: string,
  userId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(userId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only host can decline participants" }
    }

    const participant = meeting.participants.find(
      (p) => p.userId.toString() === userId
    )
    if (!participant) return { success: false, error: "Participant not found" }

    participant.status = "declined"

    // Save and notify in parallel — instant user notification
    const eventPayload: MeetingEventPayload = {
      type: "meeting:declined",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
    }
    await Promise.all([
      meeting.save(),
      emitEvent(userId, eventPayload),
    ])

    return { success: true }
  } catch (error) {
    console.error("Error declining participant:", error)
    return { success: false, error: "Failed to decline participant" }
  }
}

// ── Start a meeting (host only) ──

export async function startMeeting(meetingId: string): Promise<{
  success: boolean
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only host can start meeting" }
    }
    if (meeting.status === "ended") return { success: false, error: "This class has already ended" }
    if (!(await hostTeachesClass(meeting, currentUser))) {
      return { success: false, error: "You no longer teach this course" }
    }

    meeting.status = "active"
    meeting.startedAt = new Date()
    await meeting.save()

    return { success: true }
  } catch (error) {
    console.error("Error starting meeting:", error)
    return { success: false, error: "Failed to start meeting" }
  }
}

// ── End a meeting ──

export async function endMeeting(
  meetingId: string,
  /** Set by the "Cancel class" button only: end it only while it hasn't started, so a stale list never ends a live class. */
  opts?: { onlyIfScheduled?: boolean }
): Promise<{
  success: boolean
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only host can end meeting" }
    }
    // Ending twice (a second tab, a retry) changes nothing: re-stamping endedAt
    // would lengthen the class and lower everyone's attendance share.
    if (meeting.status === "ended") return { success: true }
    const onlyIfScheduled = opts?.onlyIfScheduled === true
    if (onlyIfScheduled && meeting.status !== "scheduled") {
      return { success: false, error: "This class has already started. End it from the class itself." }
    }

    // Collect participant IDs to notify BEFORE mutating
    const participantIdsToNotify = meeting.participants
      .filter((p) => p.status === "admitted" && p.userId.toString() !== currentUser.id)
      .map((p) => p.userId.toString())

    // 2026-11-12: one atomic, filtered write instead of a whole-document save. The
    // save's per-participant writes are version-checked, so a student joining or
    // leaving at the same moment failed the end (VersionError) and the class stayed
    // live while the host's screen showed it ended.
    // meeting.status = "ended"
    // meeting.endedAt = new Date()
    // for (const p of meeting.participants) {
    //   if (p.status === "admitted") {
    //     p.status = "left"
    //     p.leftAt = new Date()
    //   }
    // }
    const endedAt = new Date()
    const ended = await Meeting.updateOne(
      { _id: meeting._id, status: onlyIfScheduled ? "scheduled" : { $ne: "ended" } },
      {
        $set: {
          status: "ended",
          endedAt,
          "participants.$[p].status": "left",
          "participants.$[p].leftAt": endedAt,
        },
      },
      { arrayFilters: [{ "p.status": "admitted" }] }
    )
    if (ended.matchedCount === 0) {
      // Another end won the race (fine), or the class started in between (refuse the cancel).
      const current = await Meeting.findById(meeting._id).select("status").lean()
      if (!current || current.status === "ended") return { success: true }
      return { success: false, error: "This class has already started. End it from the class itself." }
    }

    // Save DB immediately, fire-and-forget Ably broadcasts
    const endPayload: MeetingEventPayload = {
      type: "meeting:ended",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
    }
    // await meeting.save()
    // await closeAllAttendance(meeting._id.toString(), meeting.endedAt ?? new Date())
    await closeAllAttendance(meeting._id.toString(), endedAt)
    // Close the room on the video service too, or a forgotten tab stays in it and the recording runs on.
    if (meeting.meetingId) backgroundSave(closeRoom(meeting.meetingId))
    // Don't block response — participants will get notified asynchronously
    if (participantIdsToNotify.length > 0) {
      backgroundSave(emitEventToMany(participantIdsToNotify, endPayload))
    }
    void recordEvent({
      level: "info",
      area: "live",
      event: "live.class_ended",
      message: `Class ended: ${meeting.title}`,
      userId: currentUser.id,
      meta: { meetingId: meeting._id.toString() },
    })

    return { success: true }
  } catch (error) {
    console.error("Error ending meeting:", error)
    return { success: false, error: "Failed to end meeting" }
  }
}

// ── Get my meetings ──

export async function getMyMeetings(): Promise<{
  success: boolean
  meetings?: MeetingWithDetails[]
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    const userId = new Types.ObjectId(currentUser.id)

    const meetings = await Meeting.find({
      $or: [
        { hostId: userId },
        // $elemMatch: without it, a student who left matched on the host's admitted row and saw the class as theirs.
        { participants: { $elemMatch: { userId, status: "admitted" } } },
      ],
      status: { $ne: "ended" },
    })
      .sort({ createdAt: -1 })
      .lean()

    // Collect all user IDs we need (hosts + participants)
    const allUserIds = new Set<string>()
    for (const m of meetings) {
      allUserIds.add(m.hostId.toString())
      for (const p of m.participants) {
        if (p.status === "admitted") allUserIds.add(p.userId.toString())
      }
    }
    const users = await User.find({ _id: { $in: [...allUserIds] } })
      .select("firstName lastName avatarUrl")
      .lean()
    const userMap = new Map(users.map((u) => [u._id.toString(), u]))

    return {
      success: true,
      meetings: meetings.map((m) => {
        const host = userMap.get(m.hostId.toString())
        const admitted = m.participants.filter((p) => p.status === "admitted")
        // Get first 4 admitted participant avatars
        const participantAvatars = admitted.slice(0, 4).map((p) => {
          const u = userMap.get(p.userId.toString())
          return {
            name: u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "Unknown",
            avatar: u?.avatarUrl || null,
          }
        })
        return {
          id: m._id.toString(),
          title: m.title,
          description: m.description,
          hostId: m.hostId.toString(),
          hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Unknown",
          hostAvatar: host?.avatarUrl || null,
          status: m.status,
          meetingId: m.meetingId,
          participantCount: admitted.length,
          maxParticipants: m.settings.maxParticipants,
          settings: serializeSettings(m.settings),
          createdAt: m.createdAt.toISOString(),
          startedAt: m.startedAt?.toISOString(),
          scheduledAt: m.scheduledAt?.toISOString(),
          // Lets the host's list offer "Cancel class" on scheduled course classes only (not interviews).
          courseId: m.courseId?.toString(),
          participantAvatars,
        }
      }),
    }
  } catch (error) {
    console.error("Error fetching meetings:", error)
    return { success: false, error: "Failed to fetch meetings" }
  }
}

// ── Get meeting details with participants ──

export async function getMeetingDetails(meetingId: string): Promise<{
  success: boolean
  meeting?: MeetingWithDetails
  participants?: MeetingParticipantDetails[]
  authToken?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }

    // Only the host, an admin, a participant or an invitee may read a meeting; anyone
    // else hears it doesn't exist (a session's title names its student).
    const isHost = meeting.hostId.toString() === currentUser.id
    const isMember =
      isHost ||
      currentUser.role === "ADMIN" ||
      meeting.participants.some((p) => p.userId.toString() === currentUser.id) ||
      (meeting.invites ?? []).some((inv) => inv.userId?.toString() === currentUser.id)
    if (!isMember) return { success: false, error: "Meeting not found" }
    // A session re-runs joinMeeting's privacy gate before any token is minted, so a
    // student who loses access mid-session stops getting fresh tokens.
    if (meeting.mentorshipSessionId && !isHost) {
      const refusal = await mentorshipSessionRefusal(meeting.mentorshipSessionId, currentUser)
      if (refusal) return { success: false, error: refusal }
    }
    // The host token goes only to a host who still teaches the course (joinMeeting's
    // rule): a tutor removed or demoted mid-class can't rejoin through a reload.
    if (isHost && !(await hostTeachesClass(meeting, currentUser))) {
      return { success: false, error: "You no longer teach this course" }
    }

    // Check participant status before parallel operations
    const myP = !isHost
      ? meeting.participants.find(
          (p) => p.userId.toString() === currentUser.id && p.status === "admitted"
        )
      : null
    // An admitted learner whose access lapsed (a refund, a plan change) keeps their row but gets no fresh room token.
    if (myP) {
      const refusal = await liveClassRefusal(meeting, currentUser)
      if (refusal) return { success: false, error: refusal }
    }

    // Parallelize user lookup + optional RTK token generation
    const participantIds = meeting.participants.map((p) => p.userId)
    const [users, rtkP] = await Promise.all([
      User.find({ _id: { $in: participantIds } })
        .select("firstName lastName avatarUrl")
        .lean(),
      myP
        ? addParticipant(meeting.meetingId, {
            name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
            customParticipantId: currentUser.id,
            presetName: "group_call_participant",
          })
        : Promise.resolve(null),
    ])

    const userMap = new Map(users.map((u) => [u._id.toString(), u]))
    const host = userMap.get(meeting.hostId.toString())

    let authToken: string | undefined
    if (isHost) {
      authToken = meeting.hostToken
    } else if (rtkP) {
      authToken = rtkP.authToken
    }

    return {
      success: true,
      authToken,
      meeting: {
        id: meeting._id.toString(),
        title: meeting.title,
        description: meeting.description,
        hostId: meeting.hostId.toString(),
        hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Unknown",
        hostAvatar: host?.avatarUrl || null,
        status: meeting.status,
        meetingId: meeting.meetingId,
        participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
        maxParticipants: meeting.settings.maxParticipants,
        settings: serializeSettings(meeting.settings),
        createdAt: meeting.createdAt.toISOString(),
        startedAt: meeting.startedAt?.toISOString(),
      },
      participants: meeting.participants.map((p) => {
        const u = userMap.get(p.userId.toString())
        return {
          userId: p.userId.toString(),
          name: u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "Unknown",
          avatar: u?.avatarUrl || null,
          role: p.role,
          status: p.status,
          joinedAt: p.joinedAt?.toISOString(),
        }
      }),
    }
  } catch (error) {
    console.error("Error fetching meeting details:", error)
    return { success: false, error: "Failed to fetch meeting details" }
  }
}

// ── The caller's own state in a room (no realtime bus) ──

/** What a client in a room polls while the Ably bus is down: the room's status and its own row. */
export type MyMeetingState = {
  status: MeetingStatus
  /** The caller's participant row; null for a host with no row. */
  myStatus: MeetingParticipantDetails["status"] | null
  role: MeetingRole | null
  /** ISO time of the host's last "Mute everyone", or null. */
  mutedAllAt: string | null
  /** ISO start time of a scheduled room, or null. */
  scheduledAt: string | null
}

/**
 * The room's status and the caller's own row, for clients that would otherwise
 * hear "meeting:ended", "meeting:kicked" and "meeting:role-changed" over Ably —
 * disabled company-wide since 2026-11 (token requests 403). One lean read; no
 * RealtimeKit token is minted. Only the host and people with a row get an answer.
 */
export async function getMyMeetingState(
  meetingId: string
): Promise<{ success: true; data: MyMeetingState } | { success: false; error: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
      .select("status hostId mutedAllAt scheduledAt participants.userId participants.status participants.role")
      .lean()
    if (!meeting) return { success: false, error: "Meeting not found" }
    const mine = meeting.participants.find((p) => p.userId.toString() === currentUser.id)
    if (!mine && meeting.hostId.toString() !== currentUser.id) return { success: false, error: "Meeting not found" }

    return {
      success: true,
      data: {
        status: meeting.status,
        myStatus: mine?.status ?? null,
        role: mine ? (mine.role as MeetingRole) : null,
        mutedAllAt: meeting.mutedAllAt ? new Date(meeting.mutedAllAt).toISOString() : null,
        scheduledAt: meeting.scheduledAt ? new Date(meeting.scheduledAt).toISOString() : null,
      },
    }
  } catch (error) {
    console.error("Error reading meeting state:", error)
    return { success: false, error: "Failed to read the meeting" }
  }
}

// ── Get pending join requests (for host) ──

export async function getPendingRequests(meetingId: string): Promise<{
  success: boolean
  requests?: MeetingParticipantDetails[]
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only host can view requests" }
    }

    const pending = meeting.participants.filter((p) => p.status === "pending")
    const userIds = pending.map((p) => p.userId)
    const users = await User.find({ _id: { $in: userIds } })
      .select("firstName lastName avatarUrl")
      .lean()
    const userMap = new Map(users.map((u) => [u._id.toString(), u]))

    return {
      success: true,
      requests: pending.map((p) => {
        const u = userMap.get(p.userId.toString())
        return {
          userId: p.userId.toString(),
          name: u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "Unknown",
          avatar: u?.avatarUrl || null,
          role: p.role,
          status: p.status,
        }
      }),
    }
  } catch (error) {
    console.error("Error fetching pending requests:", error)
    return { success: false, error: "Failed to fetch requests" }
  }
}

// ── Leave a meeting ──

export async function leaveMeeting(meetingId: string): Promise<{
  success: boolean
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    await closeAttendance(meeting._id.toString(), currentUser.id)

    // Only an admitted person leaves: a kicked or pending row must not become "left", which joinMeeting re-admits.
    const participant = meeting.participants.find(
      (p) => p.userId.toString() === currentUser.id && p.status === "admitted"
    )
    if (participant) {
      participant.status = "left"
      participant.leftAt = new Date()

      // Collect other admitted participants + host to notify
      const othersToNotify = meeting.participants
        .filter((p) => p.status === "admitted" && p.userId.toString() !== currentUser.id)
        .map((p) => p.userId.toString())
      // Always include the host (they may not be in participants array)
      if (meeting.hostId.toString() !== currentUser.id) {
        othersToNotify.push(meeting.hostId.toString())
      }
      const uniqueIds = [...new Set(othersToNotify)]

      const leftPayload: MeetingEventPayload = {
        type: "meeting:participant-left",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId: currentUser.id,
        userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        userAvatar: currentUser.avatarUrl,
        participantCount: meeting.participants.filter((p) => p.status === "admitted").length,
      }

      // Fire-and-forget — user is already leaving, no need to block. A filtered write, so a join racing the leave can't undo it.
      backgroundSave(
        Meeting.updateOne(
          { _id: meeting._id },
          { $set: { "participants.$[p].status": "left", "participants.$[p].leftAt": participant.leftAt } },
          { arrayFilters: [{ "p.userId": new Types.ObjectId(currentUser.id), "p.status": "admitted" }] }
        ).exec()
      )
      if (uniqueIds.length > 0) {
        backgroundSave(emitEventToMany(uniqueIds, leftPayload))
      }
    }

    return { success: true }
  } catch (error) {
    console.error("Error leaving meeting:", error)
    return { success: false, error: "Failed to leave meeting" }
  }
}

// ── Invite to stage (host only) ──

export async function inviteToStage(
  meetingId: string,
  userId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(userId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only the host can invite to stage" }
    }

    // Update role to participant in DB
    const participant = meeting.participants.find(
      (p) => p.userId.toString() === userId && p.status === "admitted"
    )
    if (participant) participant.role = "participant"

    // Include host in broadcast so their grid updates
    const otherParticipantIds = meeting.participants
      .filter((p) => p.status === "admitted" && p.userId.toString() !== userId)
      .map((p) => p.userId.toString())

    // Emit role-changed to the target user
    const rolePayload: MeetingEventPayload = {
      type: "meeting:role-changed",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId,
      userName: "",
      userAvatar: null,
      role: "participant",
    }
    const stagePayload: MeetingEventPayload = {
      type: "meeting:stage-invite",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      role: "participant",
    }

    const [user] = await Promise.all([
      User.findById(userId).select("firstName lastName avatarUrl").lean(),
      meeting.save(),
      emitEvent(userId, rolePayload),
      emitEvent(userId, stagePayload),
    ])

    // Broadcast role change to all others
    if (otherParticipantIds.length > 0) {
      const broadcastPayload: MeetingEventPayload = {
        type: "meeting:role-changed",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId,
        userName: user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() : "Participant",
        userAvatar: user?.avatarUrl || null,
        role: "participant",
      }
      await emitEventToMany(otherParticipantIds, broadcastPayload)
    }

    return { success: true }
  } catch (error) {
    console.error("Error inviting to stage:", error)
    return { success: false, error: "Failed to invite to stage" }
  }
}

// ── Remove from stage (host only) ──

export async function removeFromStage(
  meetingId: string,
  userId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(userId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only the host can remove from stage" }
    }

    // Update role to guest in DB
    const participant = meeting.participants.find(
      (p) => p.userId.toString() === userId && p.status === "admitted"
    )
    if (participant) participant.role = "guest"

    // Include host in broadcast so their grid updates
    const otherParticipantIds = meeting.participants
      .filter((p) => p.status === "admitted" && p.userId.toString() !== userId)
      .map((p) => p.userId.toString())

    // Emit role-changed to the target user
    const rolePayload: MeetingEventPayload = {
      type: "meeting:role-changed",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId,
      userName: "",
      userAvatar: null,
      role: "guest",
    }
    const stagePayload: MeetingEventPayload = {
      type: "meeting:stage-removed",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      role: "guest",
    }

    const [user] = await Promise.all([
      User.findById(userId).select("firstName lastName avatarUrl").lean(),
      meeting.save(),
      emitEvent(userId, rolePayload),
      emitEvent(userId, stagePayload),
    ])

    // Broadcast role change to all others
    if (otherParticipantIds.length > 0) {
      const broadcastPayload: MeetingEventPayload = {
        type: "meeting:role-changed",
        meetingId: meeting._id.toString(),
        meetingTitle: meeting.title,
        userId,
        userName: user ? `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() : "Participant",
        userAvatar: user?.avatarUrl || null,
        role: "guest",
      }
      await emitEventToMany(otherParticipantIds, broadcastPayload)
    }

    return { success: true }
  } catch (error) {
    console.error("Error removing from stage:", error)
    return { success: false, error: "Failed to remove from stage" }
  }
}

// ── Request to join stage (guest only) ──

export async function requestStage(
  meetingId: string
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }
    const meeting = await Meeting.findById(meetingId).select("hostId participants.userId participants.status").lean()
    if (!meeting) return { success: false, error: "Meeting not found" }
    const hostId = meeting.hostId.toString()
    if (!meeting.participants.some((p) => p.userId.toString() === currentUser.id && p.status === "admitted")) {
      return { success: false, error: "You're not in this meeting" }
    }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:stage-request",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      role: "guest",
    }

    // Notify host of the stage request
    return { success: true, relay: await sendOrRelay(hostId, eventPayload) }
  } catch (error) {
    console.error("Error requesting stage:", error)
    return { success: false, error: "Failed to request stage" }
  }
}

// ── Decline stage request (host only) ──

export async function declineStageRequest(
  meetingId: string,
  guestUserId: string
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(guestUserId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId).select("hostId title").lean()
    if (!meeting) return { success: false, error: "Meeting not found" }

    // Only host can decline stage requests
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only the host can decline stage requests" }
    }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:stage-request-declined",
      meetingId,
      meetingTitle: meeting.title,
      userId: guestUserId,
      userName: "",
      userAvatar: null,
      stageRequestStatus: "declined",
      hostId: currentUser.id,
      hostName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
    }

    // Notify the requesting guest that their request was declined
    return { success: true, relay: await sendOrRelay(guestUserId, eventPayload) }
  } catch (error) {
    console.error("Error declining stage request:", error)
    return { success: false, error: "Failed to decline stage request" }
  }
}

// ── Accept stage request (host only) — wrapper that changes role and notifies guest ──

export async function acceptStageRequest(
  meetingId: string,
  guestUserId: string
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(guestUserId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId).select("hostId title").lean()
    if (!meeting) return { success: false, error: "Meeting not found" }

    // Only host can accept stage requests
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only the host can accept stage requests" }
    }

    // This will promote the guest to participant and emit meeting:role-changed
    const result = await inviteToStage(meetingId, guestUserId)
    if (!result.success) return result

    // Also emit a stage-request-accepted event so the guest knows their specific request was accepted
    const acceptedPayload: MeetingEventPayload = {
      type: "meeting:stage-request-accepted",
      meetingId,
      meetingTitle: meeting.title,
      userId: guestUserId,
      userName: "",
      userAvatar: null,
      stageRequestStatus: "accepted",
      hostId: currentUser.id,
      hostName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
    }

    return { success: true, relay: await sendOrRelay(guestUserId, acceptedPayload) }
  } catch (error) {
    console.error("Error accepting stage request:", error)
    return { success: false, error: "Failed to accept stage request" }
  }
}

// ── Raise / lower hand ──

// ── Meeting history types ──

export type MeetingHistoryEntry = {
  id: string
  title: string
  hostName: string
  hostAvatar: string | null
  wasHost: boolean
  status: MeetingStatus
  participantCount: number
  participants: Array<{
    userId: string
    name: string
    avatar: string | null
    role: string
  }>
  startedAt: string | null
  endedAt: string | null
  duration: number | null // seconds
  createdAt: string
  courseThumbnailUrl?: string | null
}

// ── Get meeting history (ended meetings) ──

export async function getMeetingHistory(): Promise<{
  success: boolean
  meetings?: MeetingHistoryEntry[]
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    const userId = new Types.ObjectId(currentUser.id)

    const meetings = await Meeting.find({
      $or: [
        { hostId: userId },
        {
          "participants": {
            $elemMatch: {
              userId,
              status: { $in: ["admitted", "left"] },
            },
          },
        },
      ],
      status: "ended",
    })
      .sort({ endedAt: -1, createdAt: -1 })
      .limit(50)
      .lean()

    const hostIds = [...new Set(meetings.map((m) => m.hostId.toString()))]
    const allParticipantIds = [
      ...new Set(meetings.flatMap((m) => m.participants.map((p) => p.userId.toString()))),
    ]
    const userIds = [...new Set([...hostIds, ...allParticipantIds])]
    const users = await User.find({ _id: { $in: userIds } })
      .select("firstName lastName avatarUrl")
      .lean()
    const userMap = new Map(users.map((u) => [u._id.toString(), u]))

    return {
      success: true,
      meetings: meetings.map((m) => {
        const host = userMap.get(m.hostId.toString())
        const isHost = m.hostId.toString() === currentUser.id
        const duration =
          m.startedAt && m.endedAt
            ? Math.floor((new Date(m.endedAt).getTime() - new Date(m.startedAt).getTime()) / 1000)
            : m.endedAt && m.createdAt
              ? Math.floor((new Date(m.endedAt).getTime() - new Date(m.createdAt).getTime()) / 1000)
              : null
        const admittedParticipants = m.participants.filter(
          (p) => p.status === "admitted" || p.status === "left"
        )
        return {
          id: m._id.toString(),
          title: m.title,
          hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Unknown",
          hostAvatar: host?.avatarUrl || null,
          wasHost: isHost,
          status: m.status,
          participantCount: admittedParticipants.length,
          participants: admittedParticipants.map((p) => {
            const u = userMap.get(p.userId.toString())
            return {
              userId: p.userId.toString(),
              name: u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() : "Unknown",
              avatar: u?.avatarUrl || null,
              role: p.role,
            }
          }),
          startedAt: m.startedAt?.toISOString() || null,
          endedAt: m.endedAt?.toISOString() || null,
          duration,
          createdAt: m.createdAt.toISOString(),
          courseThumbnailUrl: (m as IMeeting).courseThumbnailUrl || null,
        }
      }),
    }
  } catch (error) {
    console.error("Error fetching meeting history:", error)
    return { success: false, error: "Failed to fetch meeting history" }
  }
}

// ── Delete a meeting from history (soft-delete for user) ──

export async function deleteMeetingHistory(
  meetingId: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const userId = new Types.ObjectId(currentUser.id)
    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }

    // Only allow deleting ended meetings from history
    if (meeting.status !== "ended") {
      return { success: false, error: "Can only delete ended meetings from history" }
    }

    // If user is the host, remove the entire meeting. A course class stays: its attendance
    // and its recording copy (/api/cron/recordings finds it through this row) depend on it.
    if (meeting.hostId.toString() === currentUser.id) {
      if (meeting.courseId) return { success: false, error: "Course classes are kept, because their attendance and recordings depend on them." }
      await Meeting.findByIdAndDelete(meetingId)
    } else {
      // Remove the user's participant entry so it no longer shows in their history
      await Meeting.findByIdAndUpdate(meetingId, {
        $pull: { participants: { userId } },
      })
    }

    return { success: true }
  } catch (error) {
    console.error("Error deleting meeting history:", error)
    return { success: false, error: "Failed to delete meeting history" }
  }
}

export async function toggleHandRaise(
  meetingId: string,
  raised: boolean
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // The client's cached participant list is ignored: the audience comes from the meeting.
    const targetIds = await roomAudience(meetingId, currentUser.id)
    if (!targetIds) return { success: false, error: "You're not in this meeting" }

    const eventPayload: MeetingEventPayload = {
      type: raised ? "meeting:hand-raised" : "meeting:hand-lowered",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
    }
    return { success: true, relay: await sendOrRelay(targetIds, eventPayload) }
  } catch (error) {
    console.error("Error toggling hand raise:", error)
    return { success: false, error: "Failed to toggle hand" }
  }
}

// ── Send reaction ──

export async function sendReaction(
  meetingId: string,
  emoji: string
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // The client's cached participant list is ignored: the audience comes from the meeting.
    const targetIds = await roomAudience(meetingId, currentUser.id)
    if (!targetIds) return { success: false, error: "You're not in this meeting" }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:reaction",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      emoji,
    }
    return { success: true, relay: await sendOrRelay(targetIds, eventPayload) }
  } catch (error) {
    console.error("Error sending reaction:", error)
    return { success: false, error: "Failed to send reaction" }
  }
}

// ── Kick a participant (host only) ──

export async function kickParticipant(
  meetingId: string,
  userId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId) || !isId(userId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only host can kick participants" }
    }

    // A filtered write, not a whole-document save: a join racing the kick can't undo it.
    await Meeting.updateOne(
      { _id: meeting._id },
      { $set: { "participants.$[p].status": "kicked", "participants.$[p].leftAt": new Date() } },
      { arrayFilters: [{ "p.userId": new Types.ObjectId(userId) }] }
    )

    const eventPayload: MeetingEventPayload = {
      type: "meeting:kicked",
      meetingId: meeting._id.toString(),
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
    }
    await Promise.all([
      emitEvent(userId, eventPayload),
      closeAttendance(meeting._id.toString(), userId),
    ])

    return { success: true }
  } catch (error) {
    console.error("Error kicking participant:", error)
    return { success: false, error: "Failed to kick participant" }
  }
}

// ── Send meeting chat message ──

export async function sendMeetingChat(
  meetingId: string,
  message: string,
  imageUrl?: string,
  videoUrl?: string
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // The client's cached participant list is ignored: the audience comes from the meeting.
    const targetIds = await roomAudience(meetingId, currentUser.id)
    if (!targetIds) return { success: false, error: "You're not in this meeting" }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:chat",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      chatMessage: message,
      chatImageUrl: imageUrl,
      chatVideoUrl: videoUrl,
      chatMessageId: `${Date.now()}-${currentUser.id}`,
    }
    return { success: true, relay: await sendOrRelay(targetIds, eventPayload) }
  } catch (error) {
    console.error("Error sending meeting chat:", error)
    return { success: false, error: "Failed to send chat" }
  }
}

// ── Create a poll ──

export async function createMeetingPoll(
  meetingId: string,
  question: string,
  options: string[],
  clientPollId?: string,
): Promise<{ success: boolean; pollId?: string; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // The client's cached participant list is ignored: the audience comes from the meeting.
    const targetIds = await roomAudience(meetingId, currentUser.id)
    if (!targetIds) return { success: false, error: "You're not in this meeting" }

    const pollId = clientPollId || `poll-${Date.now()}-${currentUser.id}`
    const eventPayload: MeetingEventPayload = {
      type: "meeting:poll",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      pollId,
      pollQuestion: question,
      pollOptions: options,
      pollVotes: Object.fromEntries(options.map((_, i) => [String(i), 0])),
    }
    return { success: true, pollId, relay: await sendOrRelay(targetIds, eventPayload) }
  } catch (error) {
    console.error("Error creating poll:", error)
    return { success: false, error: "Failed to create poll" }
  }
}

// ── Vote on a poll ──

export async function voteMeetingPoll(
  meetingId: string,
  pollId: string,
  optionIndex: number
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // The client's cached participant list is ignored: the audience comes from the meeting.
    const targetIds = await roomAudience(meetingId, currentUser.id)
    if (!targetIds) return { success: false, error: "You're not in this meeting" }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:poll-vote",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      pollId,
      pollVotes: { [String(optionIndex)]: 1 },
      optionIndex,
    }
    return { success: true, relay: await sendOrRelay(targetIds, eventPayload) }
  } catch (error) {
    console.error("Error voting on poll:", error)
    return { success: false, error: "Failed to vote" }
  }
}

// ── Mute a participant (host only) ──

export async function muteParticipant(
  meetingId: string,
  userId: string,
  muteType: "audio" | "video" | "screenshare" = "audio",
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!(await hostedRoomWith(meetingId, currentUser.id, userId))) {
      return { success: false, error: "Only the host can mute participants" }
    }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:mute-participant",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      muteType,
    }
    await emitEvent(userId, eventPayload)

    return { success: true }
  } catch (error) {
    console.error("Error muting participant:", error)
    return { success: false, error: "Failed to mute participant" }
  }
}

// ── Mute everyone (host only) ──

export async function muteAllParticipants(
  meetingId: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId).select("participants.userId participants.status hostId").lean()
    if (!meeting || meeting.hostId.toString() !== currentUser.id) {
      return { success: false, error: "Only the host can mute everyone" }
    }
    const targetIds = [
      ...new Set(meeting.participants.filter((p) => p.status === "admitted").map((p) => p.userId.toString())),
    ].filter((id) => id !== currentUser.id)

    // The bus (Ably) is disabled, so the stamp is what actually reaches the room: clients poll it.
    await Meeting.updateOne({ _id: meetingId }, { $set: { mutedAllAt: new Date() } })

    // Same event as a single mute, so every client already handles it. People can unmute themselves after.
    const eventPayload: MeetingEventPayload = {
      type: "meeting:mute-participant",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      muteType: "audio",
    }
    await emitEventToMany(targetIds, eventPayload)

    return { success: true }
  } catch (error) {
    console.error("Error muting everyone:", error)
    return { success: false, error: "Failed to mute everyone" }
  }
}

// ── Toggle screen share permission (host only) ──

export async function toggleScreenSharePermission(
  meetingId: string,
  userId: string,
  allowed: boolean
): Promise<{ success: boolean; error?: string; relay?: RoomRelay }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!(await hostedRoomWith(meetingId, currentUser.id, userId))) {
      return { success: false, error: "Only the host can change screen sharing" }
    }

    const eventPayload: MeetingEventPayload = {
      type: "meeting:screen-share-permission",
      meetingId,
      meetingTitle: "",
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      canScreenShare: allowed,
    }
    return { success: true, relay: await sendOrRelay(userId, eventPayload) }
  } catch (error) {
    console.error("Error toggling screen share permission:", error)
    return { success: false, error: "Failed to update permission" }
  }
}

// ── Broadcast speaking level to other participants ──

export async function broadcastSpeakingLevel(
  meetingId: string,
  level: number
): Promise<{ success: boolean; error?: string }> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // The room id is a string from the browser: an object would match any meeting.
    if (typeof meetingId !== "string" || !meetingId) return { success: false, error: "Meeting not found" }
    await connectDB()
    const meeting = await Meeting.findOne({ meetingId }).lean()
    if (!meeting) return { success: false, error: "Meeting not found" }

    const participants = (meeting.participants ?? []) as unknown as IMeetingParticipant[]
    const inRoom =
      meeting.hostId.toString() === currentUser.id ||
      participants.some((p) => p.status === "admitted" && p.userId.toString() === currentUser.id)
    if (!inRoom) return { success: false, error: "You're not in this meeting" }
    const admitted = participants.filter(
      (p) => p.status === "admitted" && p.userId.toString() !== currentUser.id
    )
    if (admitted.length === 0) return { success: true }

    const targetIds = admitted.map((p) => p.userId.toString())
    const eventPayload: MeetingEventPayload = {
      type: "meeting:speaking",
      meetingId,
      meetingTitle: meeting.title,
      userId: currentUser.id,
      userName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      userAvatar: currentUser.avatarUrl,
      speakingLevel: Math.min(1, Math.max(0, level)),
    }
    await emitEventToMany(targetIds, eventPayload)

    return { success: true }
  } catch (error) {
    console.error("Error broadcasting speaking level:", error)
    return { success: false, error: "Failed to broadcast" }
  }
}

// ── Create meeting from course (instructor) ──

export async function createCourseMeeting(
  courseId: string,
  title: string,
  description?: string,
  /** A future start (ISO) schedules the class instead of starting it now. */
  scheduledAtISO?: string,
): Promise<{
  success: boolean
  meeting?: MeetingWithDetails
  /** Host token for a class that starts now. A scheduled class has none — the host joins at start time. */
  authToken?: string
  notifiedCount?: number
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!isId(courseId)) return { success: false, error: "Course not found" }

    // Scheduling: a real future time only — the interview scheduler's rule.
    let scheduledAt: Date | null = null
    if (scheduledAtISO) {
      scheduledAt = new Date(scheduledAtISO)
      if (Number.isNaN(scheduledAt.getTime())) return { success: false, error: "Invalid class time" }
      if (scheduledAt.getTime() <= Date.now() + 60_000) {
        return { success: false, error: "Class time must be in the future" }
      }
    }

    // Faculty only — a marketplace seller owns courses too, but live classes
    // (which email and notify every buyer) are a faculty tool.
    if (currentUser.role !== "INSTRUCTOR" && currentUser.role !== "ADMIN") return { success: false, error: "Only faculty can run live classes" }
    // The title is emailed to every student and printed on every list.
    if (typeof title !== "string" || !title.trim()) return { success: false, error: "Give the class a title" }
    if (title.trim().length > MAX_TITLE_LENGTH) return { success: false, error: "Keep the class title under 150 characters" }
    title = title.trim()
    description = typeof description === "string" ? description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : undefined

    // The caller must teach this course: its owner or its assigned faculty (lib/teaching.ts).
    const course = await teachesCourse(currentUser, courseId, "title thumbnailUrl packages format status")
    if (!course || course.status !== "published") return { success: false, error: "Course not found" }

    // A crashed tab plus a second "Start" made two live rooms and two rounds of notices.
    if (!scheduledAt && (await Meeting.exists({ courseId: course._id, hostId: currentUser.id, status: "active" }))) {
      return { success: false, error: "You already have a live class for this course. Rejoin it, or end it, from Active Meetings." }
    }

    // Create the RTK room up front — for a scheduled class too, like interviews,
    // so the host's join at start time is instant (joinMeeting flips it live).
    // Every course class is recorded (owner, 2026-10-05): RealtimeKit starts
    // recording when the first participant — the host — joins, and
    // /api/cron/recordings copies the file to the private bucket.
    // 2026-11-12: a video service that doesn't answer said only "Failed to create meeting";
    // the tutor now hears why, and that nothing was scheduled or sent.
    // const rtkMeetingId = await createRTKMeeting(`Meeting: ${title}`, { recordOnStart: true })
    // const hostParticipant = await addParticipant(rtkMeetingId, {
    //   name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
    //   customParticipantId: currentUser.id,
    //   presetName: "group_call_host",
    // })
    let rtkMeetingId: string
    let hostParticipant: Awaited<ReturnType<typeof addParticipant>>
    try {
      rtkMeetingId = await createRTKMeeting(`Meeting: ${title}`, { recordOnStart: true })
      hostParticipant = await addParticipant(rtkMeetingId, {
        name: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
        customParticipantId: currentUser.id,
        presetName: "group_call_host",
      })
    } catch (rtkError) {
      console.error("Error creating the class room:", rtkError)
      return {
        success: false,
        error: scheduledAt
          ? "The live class service isn't answering right now, so the class wasn't scheduled and no one was notified. Try again in a few minutes."
          : "The live class service isn't answering right now, so the class didn't start and no one was notified. Try again in a few minutes.",
      }
    }

    // Create meeting record with course linkage
    const meeting = await Meeting.create({
      title,
      description,
      hostId: new Types.ObjectId(currentUser.id),
      status: scheduledAt ? "scheduled" : "active",
      meetingId: rtkMeetingId,
      hostToken: hostParticipant.authToken,
      courseId: new Types.ObjectId(courseId),
      courseThumbnailUrl: course.thumbnailUrl || undefined,
      ...(scheduledAt
        ? {
            scheduledAt,
            reminders: {
              // A class within 24 h was just announced by the creation email, so
              // its 24h reminder counts as sent; the 1h reminder still fires.
              h24SentAt: scheduledAt.getTime() - Date.now() <= 24 * 3600 * 1000 ? new Date() : null,
              h1SentAt: null,
            },
          }
        : { startedAt: new Date() }),
      participants: [
        {
          userId: new Types.ObjectId(currentUser.id),
          role: "host",
          status: "admitted",
          joinedAt: new Date(),
        },
      ],
      settings: {
        allowScreenShare: true,
        muteOnEntry: true,
        requireApproval: true,
        guestAccess: true,
        maxParticipants: 50,
      },
    })

    // Two submits (two tabs, a double click) both passed the checks above and each made a room.
    // The older record wins; the newer one is removed before anyone is emailed.
    const sibling = await Meeting.exists({
      courseId: course._id,
      hostId: currentUser.id,
      _id: { $lt: meeting._id },
      status: scheduledAt ? "scheduled" : "active",
      ...(scheduledAt ? { scheduledAt } : {}),
    })
    if (sibling) {
      await Meeting.deleteOne({ _id: meeting._id })
      backgroundSave(closeRoom(rtkMeetingId))
      return { success: false, error: "This class was already created from another tab. Open it from Active Meetings." }
    }

    // Fire-and-forget: Notify all enrolled students via email
    const meetingLink = appUrl(`/dashboard/meetings?join=${meeting._id.toString()}`)
    const hostName = `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim()

    // Only packages with live classes hear about — and may join — a class.
    const classEnrollments = (
      await Enrollment.find({
        course: new Types.ObjectId(courseId),
        status: { $in: ["active", "completed"] },
      })
        .select("user packageKey")
        .lean()
    ).filter((e) => entitlementsFor(course, e).liveClasses)

    backgroundSave(
      (async () => {
        const studentIds = classEnrollments.map((e) => e.user.toString())
        if (studentIds.length === 0) return

        const students = await User.find({ _id: { $in: studentIds } })
          .select("email firstName lastName")
          .lean()

        // Send emails in parallel (batched)
        // 2026-11-12: placeholder addresses (mobile sign-ups) are skipped, as announceClassLive
        // and the reminders cron already do — they can't receive mail.
        // const emailPromises = students.map((student) =>
        const emailPromises = students.filter((student) => mailable(student.email)).map((student) =>
          sendMeetingNotificationEmail(student.email, {
            meetingTitle: title,
            hostName,
            hostAvatarUrl: currentUser.avatarUrl || undefined,
            meetingLink,
            courseName: course.title,
            courseThumbnailUrl: course.thumbnailUrl || undefined,
            // Renders "Scheduled for …" instead of "Happening right now".
            scheduledAt: scheduledAt ? scheduledAt.toISOString() : undefined,
          })
        )
        await Promise.allSettled(emailPromises)
      })()
    )
    // A class that starts now is live already: bell + Ably for its students.
    // The creation email above already says "Happening right now", so no second email.
    if (!scheduledAt) {
      backgroundSave(announceClassLive(meeting._id.toString(), { email: false }))
    }

    void recordEvent({
      level: "info",
      area: "live",
      event: meeting.status === "scheduled" ? "live.class_scheduled" : "live.class_started",
      message: `Class ${meeting.status === "scheduled" ? "scheduled" : "started"}: ${meeting.title}`,
      userId: currentUser.id,
      meta: { meetingId: meeting._id.toString(), courseId },
    })
    return {
      success: true,
      authToken: scheduledAt ? undefined : hostParticipant.authToken,
      notifiedCount: classEnrollments.length,
      meeting: {
        id: meeting._id.toString(),
        title: meeting.title,
        description: meeting.description,
        hostId: currentUser.id,
        hostName,
        hostAvatar: currentUser.avatarUrl,
        status: meeting.status,
        meetingId: rtkMeetingId,
        participantCount: 1,
        maxParticipants: 50,
        settings: serializeSettings(meeting.settings),
        createdAt: meeting.createdAt.toISOString(),
        startedAt: meeting.startedAt?.toISOString(),
        scheduledAt: meeting.scheduledAt?.toISOString(),
        courseId: courseId,
        courseThumbnailUrl: course.thumbnailUrl || undefined,
      },
    }
  } catch (error) {
    console.error("Error creating course meeting:", error)
    return { success: false, error: "Failed to create meeting" }
  }
}

// ── Invite user by email ──

export type InviteResult = {
  success: boolean
  status: "invited" | "already_in_call" | "not_found" | "error"
  email: string
  userName?: string
  error?: string
}

export async function inviteByEmail(
  meetingId: string,
  email: string,
): Promise<InviteResult> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, status: "error", email, error: "Unauthorized" }
    if (!isId(meetingId) || typeof email !== "string") return { success: false, status: "error", email, error: "Meeting not found" }

    const meeting = await Meeting.findById(meetingId)
    if (!meeting) return { success: false, status: "error", email, error: "Meeting not found" }
    if (meeting.hostId.toString() !== currentUser.id)
      return { success: false, status: "error", email, error: "Only the host can invite" }
    if (!(await hostTeachesClass(meeting, currentUser)))
      return { success: false, status: "error", email, error: "You no longer teach this course" }

    // Find user by email
    const invitee = await User.findOne({ email: email.toLowerCase().trim() })
      .select("firstName lastName email avatarUrl")
      .lean()

    if (!invitee) {
      return { success: false, status: "not_found", email }
    }

    // Check if already in the call
    const existingParticipant = meeting.participants.find(
      (p) => p.userId.toString() === invitee._id.toString() && p.status === "admitted"
    )
    if (existingParticipant) {
      return {
        success: true,
        status: "already_in_call",
        email,
        userName: `${invitee.firstName ?? ""} ${invitee.lastName ?? ""}`.trim(),
      }
    }

    // Check if already invited
    const existingInvite = meeting.invites?.find(
      (inv) => inv.userId?.toString() === invitee._id.toString() && inv.status === "sent"
    )
    if (existingInvite) {
      return {
        success: true,
        status: "invited",
        email,
        userName: `${invitee.firstName ?? ""} ${invitee.lastName ?? ""}`.trim(),
      }
    }

    // Send invite email
    const meetingLink = appUrl(`/dashboard/meetings?join=${meetingId}`)
    const result = await sendMeetingInviteEmail(invitee.email, {
      meetingTitle: meeting.title,
      hostName: `${currentUser.firstName ?? ""} ${currentUser.lastName ?? ""}`.trim(),
      hostAvatarUrl: currentUser.avatarUrl || undefined,
      meetingLink,
      courseName: undefined,
      courseThumbnailUrl: meeting.courseThumbnailUrl || undefined,
      inviteeName: invitee.firstName,
      inviteeAvatarUrl: invitee.avatarUrl || undefined,
    })

    if (!result.success) {
      return { success: false, status: "error", email, error: result.error }
    }

    // Record invite. A push, not a save of the whole meeting: a save that raced a join or leave
    // failed (VersionError) after the email had gone, and the invite was never recorded.
    const invite = {
      userId: invitee._id,
      email: invitee.email,
      status: "sent",
      sentAt: new Date(),
    } satisfies IMeetingInvite
    backgroundSave(Meeting.updateOne({ _id: meeting._id }, { $push: { invites: invite } }))

    return {
      success: true,
      status: "invited",
      email,
      userName: `${invitee.firstName ?? ""} ${invitee.lastName ?? ""}`.trim(),
    }
  } catch (error) {
    console.error("Error inviting by email:", error)
    return { success: false, status: "error", email, error: "Failed to send invite" }
  }
}

// ── Search users by email (for invite autocomplete) ──

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export async function searchUsersByEmail(
  query: string,
  meetingId: string,
): Promise<{
  success: boolean
  users?: Array<{
    id: string
    email: string
    name: string
    avatar: string | null
    status: "available" | "already_in_call" | "invited"
  }>
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (!query.trim() || query.length < 3) return { success: true, users: [] }
    if (!isId(meetingId)) return { success: false, error: "Meeting not found" }

    // Only the host searches, to invite to their own room (as inviteByEmail).
    const host = await Meeting.findById(meetingId).select("hostId courseId mentorshipSessionId").lean()
    if (!host || host.hostId.toString() !== currentUser.id || !(await hostTeachesClass(host, currentUser))) {
      return { success: false, error: "Only the host can invite people" }
    }

    const [meeting, users] = await Promise.all([
      Meeting.findById(meetingId).select("participants invites").lean(),
      User.find({
        email: { $regex: escapeRegex(query.trim()), $options: "i" },
        _id: { $ne: new Types.ObjectId(currentUser.id) },
      })
        .select("firstName lastName email avatarUrl")
        .limit(5)
        .lean(),
    ])

    if (!meeting) return { success: false, error: "Meeting not found" }

    const admittedIds = new Set(
      meeting.participants
        .filter((p) => p.status === "admitted")
        .map((p) => p.userId.toString())
    )
    const invitedIds = new Set(
      (meeting.invites || [])
        .filter((inv) => inv.status === "sent")
        .map((inv) => inv.userId?.toString())
        .filter(Boolean) as string[]
    )

    return {
      success: true,
      users: users.map((u) => {
        const uid = u._id.toString()
        let status: "available" | "already_in_call" | "invited" = "available"
        if (admittedIds.has(uid)) status = "already_in_call"
        else if (invitedIds.has(uid)) status = "invited"
        return {
          id: uid,
          email: u.email,
          name: `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim(),
          avatar: u.avatarUrl || null,
          status,
        }
      }),
    }
  } catch (error) {
    console.error("Error searching users:", error)
    return { success: false, error: "Search failed" }
  }
}

// ── Upcoming classes (student-side, spec §12) ──

export type UpcomingClass = {
  id: string
  title: string
  courseTitle: string
  /** ISO start time. */
  scheduledAt: string
  joinHref: string
}

/** How many upcoming classes the dashboard tile and the meetings page can list. */
const UPCOMING_CLASSES_LIMIT = 10

/** A class the host hasn't started yet stays listed this long past its start time ("Waiting for your instructor"). */
const UPCOMING_CLASS_GRACE_MS = 2 * 3600 * 1000

/**
 * Scheduled course classes the student can attend: status "scheduled", start
 * time ahead or within the last UPCOMING_CLASS_GRACE_MS (a late host), on a
 * course where they hold an active/completed enrollment whose package includes
 * live classes. Soonest first. When the host starts a class it turns "active"
 * and moves to Course Sessions (getMyMeetingInvites); a cancelled one is "ended".
 */
export async function getUpcomingClasses(): Promise<UpcomingClass[]> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return []

    const enrollments = await Enrollment.find({
      user: new Types.ObjectId(currentUser.id),
      status: { $in: ["active", "completed"] },
    })
      .select("course packageKey")
      .lean()
    if (enrollments.length === 0) return []

    const courses = await Course.find({ _id: { $in: enrollments.map((e) => e.course) } })
      .select("title packages format")
      .lean()
    const coursesById = new Map(courses.map((c) => [c._id.toString(), c]))
    const classCourseIds = enrollments
      .filter((e) => {
        const course = coursesById.get(e.course.toString())
        return course ? entitlementsFor(course, e).liveClasses : false
      })
      .map((e) => e.course)
    if (classCourseIds.length === 0) return []

    const meetings = await Meeting.find({
      courseId: { $in: classCourseIds },
      status: "scheduled",
      scheduledAt: { $gte: new Date(Date.now() - UPCOMING_CLASS_GRACE_MS) },
    })
      .sort({ scheduledAt: 1 })
      .limit(UPCOMING_CLASSES_LIMIT)
      .select("title courseId scheduledAt")
      .lean()

    return meetings.map((m) => {
      const id = m._id.toString()
      return {
        id,
        title: m.title,
        courseTitle: (m.courseId && coursesById.get(m.courseId.toString())?.title) || "",
        // The query filtered on scheduledAt, so it is set.
        scheduledAt: (m.scheduledAt as Date).toISOString(),
        joinHref: `/dashboard/meetings?join=${id}`,
      }
    })
  } catch (error) {
    console.error("Error fetching upcoming classes:", error)
    return []
  }
}

// ── Get meeting invites for current user (user-side) ──

export type MeetingInviteItem = {
  id: string
  meetingId: string
  title: string
  hostName: string
  hostAvatar: string | null
  courseName: string | null
  courseThumbnailUrl: string | null
  status: MeetingStatus
  createdAt: string
}

export async function getMyMeetingInvites(): Promise<{
  success: boolean
  invites?: MeetingInviteItem[]
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // Find meetings where:
    // 1. The user is in invites list OR
    // 2. The meeting is linked to a course the user is enrolled in
    const [directInvites, enrollments] = await Promise.all([
      Meeting.find({
        "invites.userId": new Types.ObjectId(currentUser.id),
        // A booked mentorship session is listed on /dashboard/mentorship until
        // the host starts it — an invite row would show a live dot and Join.
        $or: [
          { status: { $in: ["active", "waiting"] } },
          { status: "scheduled", mentorshipSessionId: { $exists: false } },
        ],
      })
        .select("title hostId courseId courseThumbnailUrl status createdAt invites")
        .lean(),
      Enrollment.find({
        user: new Types.ObjectId(currentUser.id),
        status: { $in: ["active", "completed"] },
      })
        .select("course packageKey")
        .lean(),
    ])

    // A course's classes show only for enrollments whose package includes live classes.
    const enrolledCourses =
      enrollments.length > 0
        ? await Course.find({ _id: { $in: enrollments.map((e) => e.course) } }).select("packages format").lean()
        : []
    const coursesById = new Map(enrolledCourses.map((c) => [c._id.toString(), c]))
    const enrolledCourseIds = enrollments
      .filter((e) => {
        const course = coursesById.get(e.course.toString())
        return course ? entitlementsFor(course, e).liveClasses : false
      })
      .map((e) => e.course)

    const courseMeetings =
      enrolledCourseIds.length > 0
        ? await Meeting.find({
            courseId: { $in: enrolledCourseIds },
            // Scheduled classes are listed under Upcoming classes until the host starts them.
            status: { $in: ["active", "waiting"] },
            hostId: { $ne: new Types.ObjectId(currentUser.id) },
          })
            .select("title hostId courseId courseThumbnailUrl status createdAt")
            .lean()
        : []

    // Merge and deduplicate by meeting ID
    const allMeetings = new Map<string, (typeof directInvites)[0]>()
    for (const m of directInvites) allMeetings.set(m._id.toString(), m)
    for (const m of courseMeetings) allMeetings.set(m._id.toString(), m)

    const meetings = Array.from(allMeetings.values())
    if (meetings.length === 0) return { success: true, invites: [] }

    // Fetch host info + course names
    const hostIds = [...new Set(meetings.map((m) => m.hostId.toString()))]
    const courseIds = [...new Set(meetings.filter((m) => m.courseId).map((m) => m.courseId!.toString()))]

    const [hosts, courses] = await Promise.all([
      User.find({ _id: { $in: hostIds } }).select("firstName lastName avatarUrl").lean(),
      courseIds.length > 0
        ? Course.find({ _id: { $in: courseIds } }).select("title").lean()
        : Promise.resolve([]),
    ])

    const hostMap = new Map(hosts.map((h) => [h._id.toString(), h]))
    const courseMap = new Map(courses.map((c) => [c._id.toString(), c]))

    return {
      success: true,
      invites: meetings
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .map((m) => {
          const host = hostMap.get(m.hostId.toString())
          const course = m.courseId ? courseMap.get(m.courseId.toString()) : null
          return {
            id: m._id.toString(),
            meetingId: m._id.toString(),
            title: m.title,
            hostName: host ? `${host.firstName ?? ""} ${host.lastName ?? ""}`.trim() : "Unknown",
            hostAvatar: host?.avatarUrl || null,
            courseName: course?.title || null,
            courseThumbnailUrl: (m as IMeeting).courseThumbnailUrl || null,
            status: m.status,
            createdAt: m.createdAt.toISOString(),
          }
        }),
    }
  } catch (error) {
    console.error("Error fetching meeting invites:", error)
    return { success: false, error: "Failed to fetch invites" }
  }
}

// ── Get instructor's published courses (for meeting creation) ──

export type InstructorCourseSummary = {
  id: string
  title: string
  thumbnailUrl: string | null
  enrolledCount: number
}

export async function getInstructorCoursesForMeeting(): Promise<{
  success: boolean
  courses?: InstructorCourseSummary[]
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (currentUser.role !== "INSTRUCTOR" && currentUser.role !== "ADMIN") return { success: true, courses: [] }

    // Owned and assigned programs alike (lib/teaching.ts).
    const courses = await Course.find({ ...teachingFilter(currentUser), status: "published" })
      .select("title thumbnailUrl enrolledCount")
      .sort({ createdAt: -1 })
      .lean()

    return {
      success: true,
      courses: courses.map((c) => ({
        id: c._id.toString(),
        title: c.title,
        thumbnailUrl: c.thumbnailUrl || null,
        enrolledCount: c.enrolledCount || 0,
      })),
    }
  } catch (error) {
    console.error("Error fetching instructor courses:", error)
    return { success: false, error: "Failed to fetch courses" }
  }
}