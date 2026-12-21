"use server"

import { Types } from "mongoose"
import connectDB from "@/lib/db"
import { Call, Conversation, User, Message, type ICall, type CallType } from "@/lib/db/models"
import { getCurrentUser } from "@/lib/auth"
import { createMeeting, addParticipant } from "@/lib/realtime"
import { emitCallEvent, emitCallEventToMany, type CallEventPayload } from "@/lib/call-events"
// 2026-11-12: a first call now opens its conversation through getOrCreateConversation, which asks this. Was:
// import { instructorQaRefusal } from "@/lib/course-access"
import { getOrCreateConversation } from "@/lib/actions/messages"

// ── Helpers ──

/** Parallelize DB connection + auth — saves ~30-80ms per action */
async function initAction() {
  const [, currentUser] = await Promise.all([connectDB(), getCurrentUser()])
  return currentUser
}

/** Fire-and-forget: schedule DB write without blocking the response */
function backgroundWrite(promise: Promise<unknown>) {
  promise.catch((err) => console.error("[Call] Background write failed:", err))
}

// ──────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────

export type CallWithDetails = {
  id: string
  conversationId: string
  callerId: string
  callerName: string
  callerAvatar: string | null
  receiverId: string
  receiverName: string
  receiverAvatar: string | null
  type: CallType
  status: ICall["status"]
  duration: number
  createdAt: Date
  answeredAt?: Date
  endedAt?: Date
}

export type IncomingCall = {
  callId: string
  callerName: string
  callerAvatar: string | null
  callType: CallType
  authToken: string
}

// ──────────────────────────────────────────────
// Initiate a call
// ──────────────────────────────────────────────

export async function initiateCall(
  receiverId: string,
  type: CallType
): Promise<{
  success: boolean
  callId?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    // 2026-11-12: an id string, a known call type, and never yourself
    // (`$all: [me, me]` matched any conversation of yours and rang you).
    if (typeof receiverId !== "string" || !/^[a-f0-9]{24}$/.test(receiverId)) {
      return { success: false, error: "User not found" }
    }
    if (receiverId === currentUser.id) return { success: false, error: "You can't call yourself" }
    if (type !== "audio" && type !== "video") return { success: false, error: "Unsupported call type" }

    const callerId = new Types.ObjectId(currentUser.id)
    const recipientId = new Types.ObjectId(receiverId)

    // Parallelize conversation lookup + stale call expiry (independent operations)
    const [existingConversation, expireResult] = await Promise.all([
      Conversation.findOne({
        participants: { $all: [callerId, recipientId] },
      }),
      // Expire stale ringing calls between this pair
      Call.updateMany(
        {
          status: "ringing",
          $or: [
            { callerId, receiverId: recipientId },
            { callerId: recipientId, receiverId: callerId },
          ],
        },
        { status: "missed", endedAt: new Date() }
      ),
      // Also expire stale ringing calls involving this caller (>60s old)
      Call.updateMany(
        {
          status: "ringing",
          createdAt: { $lt: new Date(Date.now() - 60_000) },
          $or: [{ callerId }, { receiverId: callerId }],
        },
        { status: "missed", endedAt: new Date() }
      ),
    ])
    if (expireResult.modifiedCount > 0) {
      console.log(`[InitiateCall] Expired ${expireResult.modifiedCount} previous ringing calls between pair`)
    }

    let conversation = existingConversation
    if (!conversation) {
      // 2026-11-12: a first call opens the conversation through messages' own gate, so a learner
      // calls someone new only as they would message them (classmates, their tutors, support), and
      // the instructor Q&A plan rule still applies. Was:
      // const refusal = await instructorQaRefusal(currentUser, receiverId)
      // if (refusal) return { success: false, error: refusal }
      // conversation = await Conversation.create({
      //   participants: [callerId, recipientId],
      //   lastMessageAt: new Date(),
      // })
      const opened = await getOrCreateConversation(receiverId)
      if (!opened.success || !opened.conversationId) {
        return { success: false, error: opened.error ?? "Failed to initiate call" }
      }
      conversation = await Conversation.findById(opened.conversationId)
      if (!conversation) return { success: false, error: "Failed to initiate call" }
    }

    const [caller, receiver] = await Promise.all([
      User.findById(callerId).lean(),
      User.findById(recipientId).lean(),
    ])
    if (!caller || !receiver) return { success: false, error: "User not found" }

    const callerName = `${caller.firstName} ${caller.lastName}`.trim()

    // ── Phase 1: Create call record and signal receiver immediately (no RTK room yet) ──
    const call = await Call.create({
      conversationId: conversation._id,
      callerId,
      receiverId: recipientId,
      type,
      status: "ringing",
    })

    console.log(`[InitiateCall] Phase 1: Created call ${call._id} — signaling receiver immediately`)

    // Signal receiver WITHOUT authToken — they'll get it via call:tokens-ready
    const eventPayload: CallEventPayload = {
      type: "call:incoming",
      callId: call._id.toString(),
      callType: type,
      callerId: currentUser.id,
      callerName,
      callerAvatar: caller.avatarUrl || null,
      receiverId,
      conversationId: conversation._id.toString(),
      // No authToken — signal-first: ring starts ~400-900ms faster
    }
    await emitCallEvent(receiverId, eventPayload)

    return {
      success: true,
      callId: call._id.toString(),
    }
  } catch (error) {
    console.error("Error initiating call:", error)
    return { success: false, error: "Failed to initiate call" }
  }
}

// ──────────────────────────────────────────────
// Phase 2: Prepare RTK room and deliver tokens
// ──────────────────────────────────────────────

/**
 * Creates the RTK meeting room and delivers auth tokens to both parties.
 * Called fire-and-forget by the caller after Phase 1 returns.
 * Emits `call:tokens-ready` to both caller and receiver via Ably.
 */
export async function prepareCallTokens(callId: string): Promise<{
  success: boolean
  callerToken?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return { success: false, error: "Call not found" }
    const call = await Call.findById(callId)
    if (!call) return { success: false, error: "Call not found" }
    if (call.callerId.toString() !== currentUser.id) {
      return { success: false, error: "Not authorized" }
    }
    // Allow both ringing and ongoing — receiver may answer before tokens are ready
    if (call.status !== "ringing" && call.status !== "ongoing") {
      return { success: false, error: "Call is no longer active" }
    }

    const [caller, receiver] = await Promise.all([
      User.findById(call.callerId).lean(),
      User.findById(call.receiverId).lean(),
    ])
    if (!caller || !receiver) return { success: false, error: "User not found" }

    const callerName = `${caller.firstName} ${caller.lastName}`.trim()
    const receiverName = `${receiver.firstName} ${receiver.lastName}`.trim()

    // Create Cloudflare RealtimeKit meeting
    const meetingId = await createMeeting(
      `${callerName} → ${receiverName} (${call.type})`
    )

    const presetName = "group_call_host"

    // Add both participants in parallel
    const [callerParticipant, receiverParticipant] = await Promise.all([
      addParticipant(meetingId, {
        name: callerName,
        customParticipantId: currentUser.id,
        presetName,
      }),
      addParticipant(meetingId, {
        name: receiverName,
        customParticipantId: call.receiverId.toString(),
        presetName,
      }),
    ])

    // Update call record with meeting details
    call.meetingId = meetingId
    call.callerToken = callerParticipant.authToken
    call.receiverToken = receiverParticipant.authToken
    await call.save()

    console.log(`[PrepareCallTokens] Phase 2: RTK room ready for call ${callId}`)

    // Deliver tokens to BOTH parties via Ably
    const basePayload: CallEventPayload = {
      type: "call:tokens-ready",
      callId: call._id.toString(),
      callType: call.type,
      callerId: currentUser.id,
      callerName,
      callerAvatar: caller.avatarUrl || null,
      receiverId: call.receiverId.toString(),
      conversationId: call.conversationId.toString(),
    }

    await emitCallEventToMany(
      [currentUser.id, call.receiverId.toString()],
      {
        ...basePayload,
        // Each user gets both tokens — the client picks the right one based on role
        authToken: receiverParticipant.authToken,
        status: callerParticipant.authToken, // piggyback caller token in status field
      }
    )

    return {
      success: true,
      callerToken: callerParticipant.authToken,
    }
  } catch (error) {
    console.error("Error preparing call tokens:", error)
    return { success: false, error: "Failed to prepare call" }
  }
}

// ──────────────────────────────────────────────
// Answer a call
// ──────────────────────────────────────────────

export async function answerCall(callId: string): Promise<{
  success: boolean
  authToken?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return { success: false, error: "Call not found" }

    const call = await Call.findById(callId)
    if (!call) return { success: false, error: "Call not found" }
    if (call.receiverId.toString() !== currentUser.id) {
      return { success: false, error: "Not authorized to answer this call" }
    }
    if (call.status !== "ringing") {
      return { success: false, error: "Call is no longer ringing" }
    }

    // 2026-12-21: was `call.$where = { status: "ringing" }` + save(). Mongoose ignores $where on a document,
    // so a caller hanging up in the same moment ("missed") was overwritten with "ongoing", and the same call
    // answered on two devices was accepted twice. An atomic update only lands while still ringing.
    const answered = await Call.findOneAndUpdate(
      { _id: call._id, status: "ringing", endedAt: null },
      { status: "ongoing", answeredAt: new Date() },
      { new: true }
    )
    if (!answered) return { success: false, error: "Call is no longer ringing" }

    console.log(`[AnswerCall] Call ${callId} status updated to: ongoing`)

    // Notify caller: instant "answered" event
    const eventPayload: CallEventPayload = {
      type: "call:answered",
      callId,
      callType: answered.type,
      callerId: answered.callerId.toString(),
      callerName: "",
      callerAvatar: null,
      receiverId: currentUser.id,
      conversationId: answered.conversationId.toString(),
    }
    await emitCallEvent(answered.callerId.toString(), eventPayload)

    return {
      success: true,
      authToken: answered.receiverToken,
    }
  } catch (error) {
    console.error("Error answering call:", error)
    return { success: false, error: "Failed to answer call" }
  }
}

// ──────────────────────────────────────────────
// Decline a call
// ──────────────────────────────────────────────

export async function declineCall(callId: string): Promise<{
  success: boolean
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }
    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return { success: false, error: "Call not found" }

    const call = await Call.findById(callId)
    if (!call) return { success: false, error: "Call not found" }
    if (call.receiverId.toString() !== currentUser.id) {
      return { success: false, error: "Not authorized" }
    }
    if (call.status !== "ringing") {
      return { success: false, error: "Call is no longer ringing" }
    }

    // 2026-12-21: was a plain save() after the read, which overwrote "missed" (caller cancelled) or
    // "ongoing" (answered on another device) with "declined". Atomic, like answerCall.
    const declined = await Call.findOneAndUpdate(
      { _id: call._id, status: "ringing", endedAt: null },
      { status: "declined", endedAt: new Date() },
      { new: true }
    )
    if (!declined) return { success: false, error: "Call is no longer ringing" }

    const eventPayload: CallEventPayload = {
      type: "call:declined",
      callId,
      callType: declined.type,
      callerId: declined.callerId.toString(),
      callerName: "",
      callerAvatar: null,
      receiverId: currentUser.id,
      conversationId: declined.conversationId.toString(),
      status: "declined",
    }
    await emitCallEvent(declined.callerId.toString(), eventPayload)
    // System message is non-critical — fire in background
    backgroundWrite(insertCallSystemMessage(declined))

    return { success: true }
  } catch (error) {
    console.error("Error declining call:", error)
    return { success: false, error: "Failed to decline call" }
  }
}

// ──────────────────────────────────────────────
// End a call (from either side)
// ──────────────────────────────────────────────

export async function endCall(callId: string): Promise<{
  success: boolean
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return { success: false, error: "Call not found" }
    const call = await Call.findById(callId)
    if (!call) return { success: false, error: "Call not found" }

    const isParticipant =
      call.callerId.toString() === currentUser.id ||
      call.receiverId.toString() === currentUser.id
    if (!isParticipant) return { success: false, error: "Not authorized" }

    // Guard: if call is already in a terminal state, skip (prevents duplicate messages)
    if (["completed", "missed", "declined", "failed"].includes(call.status)) {
      console.log(`[EndCall] Call ${callId} already in terminal state: ${call.status}, skipping`)
      return { success: true }
    }

    // 2026-12-21: the status used to be decided from the read above. A receiver who answered in that moment
    // was recorded as "missed" with no duration. The row is now claimed first, and its status is read from it.
    const endTime = new Date()
    // The claim is `endedAt: null` (set only by ending a call, and answer/decline require it too), so
    // exactly one side wins it and the other side's answer/decline can't land after it.
    const before = await Call.findOneAndUpdate(
      { _id: callId, status: { $nin: ["completed", "missed", "declined", "failed"] }, endedAt: null },
      { endedAt: endTime },
      { new: false }
    )
    // Only the side that claims the row emits + inserts the system message (the other side lost the race).
    const wasRinging = before?.status === "ringing"
    const callerEnded = call.callerId.toString() === currentUser.id
    const newStatus = wasRinging
      ? callerEnded
        ? "missed"
        : "declined"
      : "completed"
    const duration = before?.answeredAt ? Math.floor((endTime.getTime() - before.answeredAt.getTime()) / 1000) : 0
    const updated = before
      ? await Call.findOneAndUpdate({ _id: callId }, { status: newStatus, duration }, { new: true })
      : null

    // Only emit + insert system message if WE won the race
    if (updated) {
      console.log(`[EndCall] Call ${callId} ended with status: ${newStatus}`)

      const otherUserId =
        call.callerId.toString() === currentUser.id
          ? call.receiverId.toString()
          : call.callerId.toString()

      const eventType = wasRinging ? "call:cancelled" as const : "call:ended" as const

      const eventPayload: CallEventPayload = {
        type: eventType,
        callId,
        callType: call.type,
        callerId: call.callerId.toString(),
        callerName: "",
        callerAvatar: null,
        receiverId: call.receiverId.toString(),
        conversationId: call.conversationId.toString(),
        status: newStatus,
      }
      // Emit instantly, system message in background
      await emitCallEvent(otherUserId, eventPayload)
      backgroundWrite(insertCallSystemMessage(updated))
    } else {
      console.log(`[EndCall] Call ${callId} was already ended by the other participant`)
    }

    return { success: true }
  } catch (error) {
    console.error("Error ending call:", error)
    return { success: false, error: "Failed to end call" }
  }
}

// ──────────────────────────────────────────────
// Get call history for a conversation
// ──────────────────────────────────────────────

export async function getCallHistory(conversationId: string): Promise<{
  success: boolean
  calls?: CallWithDetails[]
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    if (typeof conversationId !== "string" || !/^[a-f0-9]{24}$/.test(conversationId)) return { success: false, error: "Conversation not found" }
    // Only a participant reads a conversation's calls.
    const inConversation = await Conversation.exists({
      _id: conversationId,
      participants: new Types.ObjectId(currentUser.id),
    })
    if (!inConversation) return { success: false, error: "Conversation not found" }

    const calls = await Call.find({
      conversationId: new Types.ObjectId(conversationId),
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("callerId", "firstName lastName avatarUrl")
      .populate("receiverId", "firstName lastName avatarUrl")
      .lean()

    // 2026-11-12: a participant whose account no longer exists threw and lost the whole history.
    // const callsWithDetails: CallWithDetails[] = calls.map((c) => {
    const callsWithDetails: CallWithDetails[] = calls.filter((c) => c.callerId && c.receiverId).map((c) => {
      const caller = c.callerId as unknown as {
        _id: Types.ObjectId
        firstName: string
        lastName: string
        avatarUrl?: string
      }
      const receiver = c.receiverId as unknown as {
        _id: Types.ObjectId
        firstName: string
        lastName: string
        avatarUrl?: string
      }

      return {
        id: c._id.toString(),
        conversationId: c.conversationId.toString(),
        callerId: caller._id.toString(),
        callerName: `${caller.firstName} ${caller.lastName}`.trim(),
        callerAvatar: caller.avatarUrl || null,
        receiverId: receiver._id.toString(),
        receiverName: `${receiver.firstName} ${receiver.lastName}`.trim(),
        receiverAvatar: receiver.avatarUrl || null,
        type: c.type,
        status: c.status,
        duration: c.duration,
        createdAt: c.createdAt,
        answeredAt: c.answeredAt,
        endedAt: c.endedAt,
      }
    })

    return { success: true, calls: callsWithDetails }
  } catch (error) {
    console.error("Error fetching call history:", error)
    return { success: false, error: "Failed to fetch call history" }
  }
}

// ──────────────────────────────────────────────
// Helper: Insert a call event system message
// ──────────────────────────────────────────────

async function insertCallSystemMessage(call: ICall) {
  let durationStr: string | null = null

  if (call.status === "completed") {
    const mins = Math.floor(call.duration / 60)
    const secs = call.duration % 60
    durationStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
  }

  // Structured call event format: CALL_EVENT:type:status:duration:callerId
  const content = `CALL_EVENT:${call.type}:${call.status}:${durationStr || "0"}:${call.callerId}`

  await Message.create({
    conversationId: call.conversationId,
    senderId: call.callerId,
    receiverId: call.receiverId,
    content,
    type: "text",
    isRead: false,
    isDelivered: true,
  })

  // Update conversation lastMessage
  const msg = await Message.findOne({
    conversationId: call.conversationId,
  }).sort({ createdAt: -1 })

  if (msg) {
    await Conversation.findByIdAndUpdate(call.conversationId, {
      lastMessage: msg._id,
      lastMessageAt: msg.createdAt,
    })
  }
}

// ──────────────────────────────────────────────
// Get call status (for outgoing call polling)
// ──────────────────────────────────────────────

export async function getCallStatus(callId: string): Promise<{
  success: boolean
  status?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    // Force fresh read - findOne creates a new query each time
    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return { success: false, error: "Call not found" }
    const me = new Types.ObjectId(currentUser.id)
    const call = await Call.findOne({ _id: callId, $or: [{ callerId: me }, { receiverId: me }] })
    if (!call) return { success: false, error: "Call not found" }

    console.log(`[GetCallStatus] Call ${callId} status: ${call.status}`)
    return { success: true, status: call.status }
  } catch (error) {
    console.error("Error getting call status:", error)
    return { success: false, error: "Failed to get call status" }
  }
}

// ──────────────────────────────────────────────
// Expire stale ringing calls (cleanup — call from a cron or on poll)
// ──────────────────────────────────────────────

export async function expireRingingCalls(): Promise<void> {
  // 2026-11-12: a server action anyone could call, signed out included, that
  // ended every ringing call on the platform. Now: the caller's own calls only,
  // as pollIncomingCall does.
  const currentUser = await initAction()
  if (!currentUser) return
  const me = new Types.ObjectId(currentUser.id)
  const thirtySecondsAgo = new Date(Date.now() - 30_000)

  // const staleCalls = await Call.find({
  //   status: "ringing",
  //   createdAt: { $lt: thirtySecondsAgo },
  // })
  const staleCalls = await Call.find({
    status: "ringing",
    createdAt: { $lt: thirtySecondsAgo },
    $or: [{ callerId: me }, { receiverId: me }],
  })

  for (const call of staleCalls) {
    // Atomic update: only expire if still ringing (prevents race with endCall/declineCall)
    const updated = await Call.findOneAndUpdate(
      { _id: call._id, status: "ringing" },
      { status: "missed", endedAt: new Date() },
      { new: true }
    )
    if (updated) {
      await insertCallSystemMessage(updated)

      // Notify both participants
      const eventPayload: CallEventPayload = {
        type: "call:ended",
        callId: call._id.toString(),
        callType: updated.type,
        callerId: updated.callerId.toString(),
        callerName: "",
        callerAvatar: null,
        receiverId: updated.receiverId.toString(),
        conversationId: updated.conversationId.toString(),
        status: "missed",
      }
      await emitCallEvent(updated.callerId.toString(), eventPayload)
      await emitCallEvent(updated.receiverId.toString(), eventPayload)
    }
  }
}

// ──────────────────────────────────────────────
// Poll for incoming calls (server action replacement for /api/calls/poll)
// ──────────────────────────────────────────────

export async function pollIncomingCall(): Promise<{
  incoming: {
    callId: string
    callerId: string
    callerName: string
    callerAvatar: string | null
    callType: CallType
    conversationId: string
    authToken?: string
  } | null
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { incoming: null }

    const userId = new Types.ObjectId(currentUser.id)

    // Parallelize stale call expiry + incoming call query
    const staleThreshold = new Date(Date.now() - 30_000)
    const [expireResult, incomingCall] = await Promise.all([
      // Only expire stale ringing calls where THIS user is a participant
      // (not global — global cleanup was killing other users' active ringing calls)
      Call.updateMany(
        {
          status: "ringing",
          createdAt: { $lt: staleThreshold },
          $or: [{ callerId: userId }, { receiverId: userId }],
        },
        { status: "missed", endedAt: new Date() }
      ),
      Call.findOne({
        receiverId: userId,
        status: "ringing",
        createdAt: { $gte: staleThreshold },
      })
        .sort({ createdAt: -1 })
        .lean(),
    ])
    if (expireResult.modifiedCount > 0) {
      console.log(`[PollIncoming] Expired ${expireResult.modifiedCount} stale calls for user ${currentUser.id}`)
    }

    if (!incomingCall) {
      return { incoming: null }
    }

    console.log(`[PollIncoming] Found incoming call ${incomingCall._id} with status: ${incomingCall.status}`)

    // Get caller info
    const caller = await User.findById(incomingCall.callerId)
      .select<Pick<import("@/lib/db/models").IUser, "firstName" | "lastName" | "avatarUrl">>(
        "firstName lastName avatarUrl"
      )
      .lean()

    return {
      incoming: {
        callId: incomingCall._id.toString(),
        callerId: incomingCall.callerId.toString(),
        callerName: caller
          ? `${caller.firstName} ${caller.lastName}`.trim()
          : "Unknown",
        callerAvatar: caller?.avatarUrl || null,
        callType: incomingCall.type,
        conversationId: incomingCall.conversationId.toString(),
        authToken: incomingCall.receiverToken,
      },
    }
  } catch (error) {
    console.error("Error polling incoming calls:", error)
    return { incoming: null }
  }
}

// ──────────────────────────────────────────────
// Get active call for the current user (for reconnection after refresh)
// Returns the ongoing call if one exists, with auth token
// ──────────────────────────────────────────────

export type ActiveCallInfo = {
  callId: string
  callType: CallType
  participantId: string
  participantName: string
  participantAvatar: string | null
  isIncoming: boolean
  conversationId: string
  authToken: string
  answeredAt: string
}

export async function getActiveCall(): Promise<{
  activeCall: ActiveCallInfo | null
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { activeCall: null }

    const userId = new Types.ObjectId(currentUser.id)
    // Only return calls that are "ongoing" (answered, not ended) and recent (< 2 hours)
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)

    const call = await Call.findOne({
      $or: [{ callerId: userId }, { receiverId: userId }],
      status: "ongoing",
      answeredAt: { $gte: twoHoursAgo },
    })
      .sort({ answeredAt: -1 })
      .lean()

    if (!call) return { activeCall: null }

    const isCaller = call.callerId.toString() === currentUser.id
    const otherUserId = isCaller ? call.receiverId : call.callerId
    const authToken = isCaller ? call.callerToken : call.receiverToken

    if (!authToken) return { activeCall: null }

    const otherUser = await User.findById(otherUserId)
      .select("firstName lastName avatarUrl")
      .lean()

    return {
      activeCall: {
        callId: call._id.toString(),
        callType: call.type,
        participantId: otherUserId.toString(),
        participantName: otherUser
          ? `${otherUser.firstName} ${otherUser.lastName}`.trim()
          : "Unknown",
        participantAvatar: otherUser?.avatarUrl || null,
        isIncoming: !isCaller,
        conversationId: call.conversationId.toString(),
        authToken,
        answeredAt: call.answeredAt?.toISOString() || new Date().toISOString(),
      },
    }
  } catch (error) {
    console.error("Error getting active call:", error)
    return { activeCall: null }
  }
}

// ──────────────────────────────────────────────
// Rejoin an active call (emit event to the other participant)
// ──────────────────────────────────────────────

export async function rejoinCall(callId: string): Promise<{
  success: boolean
  authToken?: string
  error?: string
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { success: false, error: "Unauthorized" }

    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return { success: false, error: "Call not found" }
    const call = await Call.findById(callId).lean()
    if (!call) return { success: false, error: "Call not found" }

    // Only allow rejoin for ongoing calls
    if (call.status !== "ongoing") {
      return { success: false, error: "Call is not ongoing" }
    }

    const isCaller = call.callerId.toString() === currentUser.id
    const isReceiver = call.receiverId.toString() === currentUser.id
    if (!isCaller && !isReceiver) {
      return { success: false, error: "Not a participant" }
    }

    const authToken = isCaller ? call.callerToken : call.receiverToken
    if (!authToken) return { success: false, error: "No auth token available" }

    // Notify the other participant that this user has rejoined
    const otherUserId = isCaller
      ? call.receiverId.toString()
      : call.callerId.toString()

    const callerUser = await User.findById(call.callerId).select("firstName lastName avatarUrl").lean()

    const eventPayload: CallEventPayload = {
      type: "call:participant-rejoined",
      callId: call._id.toString(),
      callType: call.type,
      callerId: call.callerId.toString(),
      callerName: callerUser ? `${callerUser.firstName} ${callerUser.lastName}`.trim() : "",
      callerAvatar: callerUser?.avatarUrl || null,
      receiverId: call.receiverId.toString(),
      conversationId: call.conversationId.toString(),
    }
    await emitCallEvent(otherUserId, eventPayload)

    return { success: true, authToken }
  } catch (error) {
    console.error("Error rejoining call:", error)
    return { success: false, error: "Failed to rejoin call" }
  }
}

// ──────────────────────────────────────────────
// Cleanup orphaned calls for the current user
// Called on page load to recover from crashes, HMR, navigation, etc.
// Only cleans STALE calls — recent ongoing calls are kept for reconnection
// ──────────────────────────────────────────────

export async function cleanupOrphanedCalls(): Promise<{
  cleaned: number
}> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return { cleaned: 0 }

    const userId = new Types.ObjectId(currentUser.id)
    const now = new Date()
    // Only clean calls older than 2 hours — recent ongoing calls may be reconnectable
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
    // Ringing calls are stale after 60 seconds
    const sixtySecondsAgo = new Date(Date.now() - 60_000)

    // Find stale calls:
    // - "ringing" calls older than 60s (they timed out)
    // - "ongoing" calls older than 2h (abandoned)
    const orphanedCalls = await Call.find({
      $and: [
        { $or: [{ callerId: userId }, { receiverId: userId }] },
        {
          $or: [
            { status: "ringing", createdAt: { $lt: sixtySecondsAgo } },
            { status: "ongoing", answeredAt: { $lt: twoHoursAgo } },
          ],
        },
      ],
    }).lean()

    let cleaned = 0

    for (const call of orphanedCalls) {
      const isRinging = call.status === "ringing"
      const newStatus = isRinging ? "missed" : "completed"
      let duration = 0
      if (call.answeredAt) {
        duration = Math.floor((now.getTime() - call.answeredAt.getTime()) / 1000)
      }

      const updated = await Call.findOneAndUpdate(
        {
          _id: call._id,
          status: { $nin: ["completed", "missed", "declined", "failed"] },
        },
        { status: newStatus, endedAt: now, duration },
        { new: true }
      )

      if (updated) {
        cleaned++
        const age = now.getTime() - call.createdAt.getTime()
        console.log(`[CleanupOrphaned] Cleaned call ${call._id} (was ${call.status} → ${newStatus}, age: ${Math.round(age / 1000)}s)`)

        // Notify the other participant so their UI updates too
        const otherUserId =
          call.callerId.toString() === currentUser.id
            ? call.receiverId.toString()
            : call.callerId.toString()

        const eventPayload: CallEventPayload = {
          type: "call:ended",
          callId: call._id.toString(),
          callType: call.type,
          callerId: call.callerId.toString(),
          callerName: "",
          callerAvatar: null,
          receiverId: call.receiverId.toString(),
          conversationId: call.conversationId.toString(),
          status: newStatus,
        }
        emitCallEvent(otherUserId, eventPayload).catch(() => {})
        backgroundWrite(insertCallSystemMessage(updated))
      }
    }

    if (cleaned > 0) {
      console.log(`[CleanupOrphaned] Cleaned ${cleaned} orphaned calls for user ${currentUser.id}`)
    }

    return { cleaned }
  } catch (error) {
    console.error("Error cleaning up orphaned calls:", error)
    return { cleaned: 0 }
  }
}

// ──────────────────────────────────────────────
// End call by beacon (fire-and-forget on page unload)
// Uses a simple callId approach for Navigator.sendBeacon
// ──────────────────────────────────────────────

export async function endCallByCallId(callId: string): Promise<void> {
  try {
    const currentUser = await initAction()
    if (!currentUser) return

    // The beacon body is any string from the browser: a bad id threw a CastError and logged on every unload.
    if (typeof callId !== "string" || !/^[a-f0-9]{24}$/.test(callId)) return

    const now = new Date()
    const call = await Call.findById(callId).lean()
    if (!call) return

    if (["completed", "missed", "declined", "failed"].includes(call.status)) return

    const isParticipant =
      call.callerId.toString() === currentUser.id ||
      call.receiverId.toString() === currentUser.id
    if (!isParticipant) return

    let duration = 0
    if (call.answeredAt) {
      duration = Math.floor((now.getTime() - call.answeredAt.getTime()) / 1000)
    }

    const newStatus = call.status === "ringing" ? "missed" : "completed"

    const updated = await Call.findOneAndUpdate(
      { _id: callId, status: { $nin: ["completed", "missed", "declined", "failed"] } },
      { status: newStatus, endedAt: now, duration },
      { new: true }
    )

    if (updated) {
      const otherUserId =
        call.callerId.toString() === currentUser.id
          ? call.receiverId.toString()
          : call.callerId.toString()

      const eventPayload: CallEventPayload = {
        type: call.status === "ringing" ? "call:cancelled" : "call:ended",
        callId,
        callType: call.type,
        callerId: call.callerId.toString(),
        callerName: "",
        callerAvatar: null,
        receiverId: call.receiverId.toString(),
        conversationId: call.conversationId.toString(),
        status: newStatus,
      }
      await emitCallEvent(otherUserId, eventPayload)
    }
  } catch (error) {
    console.error("[EndCallByCallId] Error:", error)
  }
}
