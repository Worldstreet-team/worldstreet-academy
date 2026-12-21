/**
 * Server-side real-time event bus using Ably.
 * Handles call events, message events, and meeting events.
 *
 * Server actions publish events via Ably REST API.
 * Clients subscribe via Ably Realtime WebSocket (see use-call-events.ts).
 *
 * Channel naming: `user:<userId>` — one channel per user.
 * Event name: `event` — payload contains the type discriminator.
 */

import Ably from "ably"

// ── Call event types ──

export type CallEventType =
  | "call:incoming"
  | "call:answered"
  | "call:ended"
  | "call:declined"
  | "call:cancelled"
  | "call:busy"
  | "call:participant-rejoined"
  | "call:tokens-ready"

export type CallEventPayload = {
  type: CallEventType
  callId: string
  callType: "video" | "audio"
  callerId: string
  callerName: string
  callerAvatar: string | null
  receiverId: string
  conversationId: string
  status?: string
  /** Receiver's auth token — included in call:incoming so answer can start RTK init immediately */
  authToken?: string
}

// ── Message event types ──

export type MessageEventType =
  | "message:new"
  | "message:read"
  | "message:deleted"

// ── Meeting event types ──

export type MeetingEventType =
  | "meeting:join-request"
  | "meeting:admitted"
  | "meeting:declined"
  | "meeting:ended"
  | "meeting:participant-joined"
  | "meeting:participant-left"
  | "meeting:stage-invite"
  | "meeting:stage-removed"
  | "meeting:stage-request"
  | "meeting:stage-request-declined"
  | "meeting:stage-request-accepted"
  | "meeting:role-changed"
  | "meeting:hand-raised"
  | "meeting:hand-lowered"
  | "meeting:reaction"
  | "meeting:kicked"
  | "meeting:chat"
  | "meeting:poll"
  | "meeting:poll-vote"
  | "meeting:mute-participant"
  | "meeting:screen-share-permission"
  | "meeting:lobby-update"
  | "meeting:speaking"
  | "meeting:session-replaced"

export type MeetingEventPayload = {
  type: MeetingEventType
  meetingId: string
  meetingTitle: string
  userId: string
  userName: string
  userAvatar: string | null
  /** RTK auth token — included in meeting:admitted so joiner can init immediately */
  authToken?: string
  /** Emoji for reactions */
  emoji?: string
  /** Chat message content */
  chatMessage?: string
  chatImageUrl?: string
  chatVideoUrl?: string
  chatMessageId?: string
  /** Poll data */
  pollId?: string
  pollQuestion?: string
  pollOptions?: string[]
  pollVotes?: Record<string, number>
  pollVoters?: Record<string, string>
  optionIndex?: number
  /** Permission flag */
  canScreenShare?: boolean
  /** Participant role */
  role?: "host" | "co-host" | "participant" | "guest"
  /** Stage request status - for tracking guest requests to speak */
  stageRequestStatus?: "requested" | "accepted" | "declined"
  /** Host info - who processed the request */
  hostId?: string
  hostName?: string
  /** Lobby update data - for real-time meeting list updates */
  participantCount?: number
  meetingStatus?: "scheduled" | "waiting" | "active" | "ended"
  /** Speaking indicator - audio level 0-1 */
  speakingLevel?: number
  /** Mute type for meeting:mute-participant */
  muteType?: "audio" | "video" | "screenshare"
}

export type MessageEventPayload = {
  type: MessageEventType
  messageId: string
  conversationId: string
  senderId: string
  senderName: string
  senderAvatar: string | null
  content: string
  messageType: "text" | "image" | "video" | "audio" | "file"
  fileUrl?: string
  fileUrls?: string[]
  fileName?: string
  fileSize?: string
  duration?: string
  waveform?: number[]
  timestamp: string
}

// ── Notification event types ──
// Additive event type — mobile ignores unknown types, so this is contract-safe.

export type NotificationEventType = "notification:new"

export type NotificationEventPayload = {
  type: NotificationEventType
  notificationId: string
  notifType: "application" | "course" | "payment" | "meeting" | "system"
  title: string
  body: string
  href?: string
  createdAt: string
}

// ── Unified event type ──

export type SSEEventPayload =
  | CallEventPayload
  | MessageEventPayload
  | MeetingEventPayload
  | NotificationEventPayload

// ── Ably REST client (server-side, lazy-initialized) ──

let _ablyRest: Ably.Rest | null = null

function getAblyRest(): Ably.Rest {
  if (!_ablyRest) {
    const key = process.env.ABLY_API_KEY
    if (!key) {
      throw new Error("[Ably] ABLY_API_KEY environment variable is not set")
    }
    _ablyRest = new Ably.Rest({ key })
  }
  return _ablyRest
}

let _refusedUntil = 0
// Any failure (account disabled, bad or missing key, network) pauses publishing for a minute, and only the first is logged.
// 2026-12-21: was 401/403 only, so a disabled account with another status logged every event.
let _warnedAblyDown = false

/**
 * An in-room event the realtime service refused, handed back to its sender: the sender's browser
 * passes it to the room over the class connection. `to` = the one person it is for.
 */
export type RoomRelay = MeetingEventPayload & { to?: string }

/**
 * Publish an event to a specific user's Ably channel. Never throws: false = it did not go out.
 */
export async function emitEvent(userId: string, event: SSEEventPayload): Promise<boolean> {
  // The account refused us a moment ago (disabled, bad key): that does not change within a minute, and
  // one chat line in a class of 60 must not wait on, and log, 60 more refusals.
  if (Date.now() < _refusedUntil) return false
  try {
    const ably = getAblyRest()
    const channel = ably.channels.get(`user:${userId}`)
    await channel.publish("event", event)
    console.log(`[Ably] Published ${event.type} to user:${userId}`)
    return true
  } catch (err) {
    _refusedUntil = Date.now() + 60_000
    if (!_warnedAblyDown) {
      _warnedAblyDown = true
      console.warn(`[Ably] Live updates are off (${event.type} to user:${userId} failed). Pages fall back to polling.`, err)
    }
    return false
  }
}

// Backwards-compat alias
export const emitCallEvent = emitEvent

/**
 * Publish an event to multiple users' Ably channels.
 */
export async function emitEventToMany(
  userIds: string[],
  event: SSEEventPayload
): Promise<boolean> {
  if (userIds.length === 0) return true
  // The first publish decides: if the bus is refusing, the rest of the room is not tried at all
  // (a Promise.all would start all of them before the first refusal came back).
  if (!(await emitEvent(userIds[0], event))) return false
  const sent = await Promise.all(userIds.slice(1).map((userId) => emitEvent(userId, event)))
  return sent.every(Boolean)
}

// Backwards-compat alias
export const emitCallEventToMany = emitEventToMany

/**
 * Create an Ably token for client-side use.
 * The token is scoped to subscribe on the user's channel only.
 */
export async function createAblyToken(
  userId: string
): Promise<Ably.TokenDetails> {
  const ably = getAblyRest()
  const tokenRequest = await ably.auth.createTokenRequest({
    clientId: userId,
    capability: {
      [`user:${userId}`]: ["subscribe"],
      // Shared online-presence channel (matches the mobile client) so web and
      // mobile users can see each other's online status.
      "presence:academy": ["subscribe", "presence"],
    },
    ttl: 60 * 60 * 1000, // 1 hour
  })
  // Exchange the token request for an actual token
  const token = await ably.auth.requestToken(tokenRequest)
  return token
}
