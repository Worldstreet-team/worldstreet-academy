"use client"
import { CircleCheckIcon, LinkIcon, Minimize2Icon } from "@/components/icons"

import { useState, useEffect, useRef, useCallback, useSyncExternalStore } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useSearchParams, useRouter } from "next/navigation"
import { Topbar } from "@/components/platform/topbar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/system"
import { cn } from "@/lib/utils"
import { rtkClient } from "@/lib/rtk-client"
import { hostMayStart } from "@/lib/class-schedule"
import { useUser } from "@/components/providers/user-provider"
import { useMeeting } from "@/components/providers/meeting-provider"
import type { MeetingEventPayload } from "@/lib/call-events"
import {
  createMeeting,
  joinMeeting,
  getMeetingDetails,
  endMeeting as endMeetingAction,
  leaveMeeting,
  admitParticipant,
  declineParticipant,
  toggleHandRaise,
  sendReaction,
  kickParticipant,
  sendMeetingChat,
  createMeetingPoll,
  voteMeetingPoll,
  muteParticipant,
  muteAllParticipants,
  toggleScreenSharePermission,
  deleteMeetingHistory,
  inviteToStage,
  removeFromStage,
  requestStage,
  declineStageRequest,
  acceptStageRequest,
  getMyMeetingState,
  type MeetingWithDetails,
  type MeetingParticipantDetails,
  type MeetingHistoryEntry,
  type MeetingRole,
} from "@/lib/actions/meetings"
import { useMyMeetings, useMeetingHistory, queryKeys } from "@/lib/hooks/queries"
import {
  playMeetingCreating,
  playMeetingJoined,
  playScreenShare,
  playHandRaise,
  playReaction,
  playMeetingEnded,
  playChatMessage,
} from "@/lib/sounds"
import {
  MeetingTimer,
  ParticipantTile,
  RemoteParticipantTile,
  ScreenShareView,
  SetupOverlay,
  WaitingRoom,
  MeetingEndedScreen,
  RoomNotice,
  MeetingSidePanel,
  MeetingControls,
  CreateMeetingModal,
  MeetingQuickActions,
  ActiveMeetingsList,
  MeetingHistory,
  ReturnToMeetingBanner,
} from "@/components/meetings"

import { Whiteboard } from "@/components/meetings/whiteboard"
import { useRoomLink } from "@/lib/hooks/use-room-link"
import { RenderIcon } from "@/components/shared/render-icon"
import type { ActiveTab, ChatMessage, Poll, PollVoter } from "@/components/meetings"
import { MeetingInvitesList } from "@/components/meetings/meeting-invites"
import { UpcomingClassesList } from "@/components/meetings/upcoming-classes-list"

const TILES_PER_PAGE = 4
/** The room someone is in, kept for this tab so a reloaded page can put them back (see the effect that reads it). */
const ROOM_KEY = "ws:class-room"
const NO_SHARE_NOTICE = "This phone's browser can't share its screen. Use the whiteboard, or join from a laptop to share."
/** Shown when a server call throws (the connection dropped), so the setup overlay clears. */
const NETWORK_ERROR = "Couldn't reach the server. Check your connection, then try again."
/** No store to follow: useSyncExternalStore gives false on the server and through hydration, true after. */
const subscribeNever = () => () => {}

/** How often someone in a room they don't host re-reads its state (see the poll effect below). */
const ROOM_STATE_POLL_MS = 20_000

/** How often someone waiting to be let in re-reads their own row (the admit notice rides Ably, which is off). */
const WAITING_POLL_MS = 4_500

type ScreenSharer = { id: string; name: string; isLocal: boolean }

/**
 * A class or mentorship session that hasn't started names its start time in the
 * viewer's timezone — or, once that has passed, the late host.
 */
function joinErrorMessage(result: { error?: string; startsAt?: string }): string {
  if (result.startsAt) {
    const isSession = result.error === "This session hasn't started yet"
    if (new Date(result.startsAt).getTime() <= Date.now()) {
      return isSession ? "Your mentor hasn't started this session yet" : "Your instructor hasn't started this class yet"
    }
    const when = new Date(result.startsAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
    return `${isSession ? "This session" : "This class"} hasn't started yet — it begins ${when}`
  }
  return result.error ?? "Couldn't join this meeting"
}

export default function MeetingsPage() {
  const user = useUser()
  const searchParams = useSearchParams()
  const router = useRouter()
  const meetingCtx = useMeeting()

  /* ── STATE ── */

  const queryClient = useQueryClient()
  // The shell caches the meetings list, so it can hold data before this page hydrates while the server
  // rendered "loading". Lists show nothing until the page is hydrated (React #418).
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false)
  const { data: meetingsData = [], isLoading: isLoadingMeetingsData } = useMyMeetings()
  const { data: historyData = [], isLoading: isLoadingHistoryData } = useMeetingHistory()
  const meetings = hydrated ? meetingsData : []
  const meetingHistory = hydrated ? historyData : []
  const isLoadingMeetings = !hydrated || isLoadingMeetingsData
  const isLoadingHistory = !hydrated || isLoadingHistoryData
  const [showCreate, setShowCreate] = useState(false)

  const [activeMeeting, setActiveMeeting] = useState<MeetingWithDetails | null>(null)
  const [isMuted, setIsMuted] = useState(false)
  const [isVideoOff, setIsVideoOff] = useState(true)
  const [isScreenSharing, setIsScreenSharing] = useState(false)
  const [meetingStartTime, setMeetingStartTime] = useState<Date | null>(null)
  const [admittedParticipants, setAdmittedParticipants] = useState<MeetingParticipantDetails[]>([])
  const [pendingRequests, setPendingRequests] = useState<MeetingParticipantDetails[]>([])
  const [remoteParticipants, setRemoteParticipants] = useState<
    Map<string, { name: string; audioEnabled: boolean; videoEnabled: boolean; userId?: string; avatar?: string | null }>
  >(new Map())
  const [isJoined, setIsJoined] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [screenSharer, setScreenSharer] = useState<ScreenSharer | null>(null)

  const [raisedHands, setRaisedHands] = useState<Set<string>>(new Set())
  const [myHandRaised, setMyHandRaised] = useState(false)
  const [showReactionPicker, setShowReactionPicker] = useState(false)
  const [tileReactions, setTileReactions] = useState<Map<string, string>>(new Map())
  const tileReactionTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const [gridPage, setGridPage] = useState(0)
  const swipeTouchRef = useRef<{ x: number; y: number; time: number } | null>(null)
  const [setupMessage, setSetupMessage] = useState<string | null>(null)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [waitingForApproval, setWaitingForApproval] = useState<string | null>(null)
  const [waitingMeetingId, setWaitingMeetingId] = useState<string | null>(null)

  const [activeTab, setActiveTab] = useState<ActiveTab | null>(null)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatInput, setChatInput] = useState("")
  const [unreadChat, setUnreadChat] = useState(0)

  const [polls, setPolls] = useState<Poll[]>([])
  const [showCreatePoll, setShowCreatePoll] = useState(false)
  const [pollQuestion, setPollQuestion] = useState("")
  const [pollOptions, setPollOptions] = useState(["", ""])
  const [myVotes, setMyVotes] = useState<Set<string>>(new Set())

  const [isLoudspeaker, setIsLoudspeaker] = useState(true)
  const [screenSharePermissions, setScreenSharePermissions] = useState<Map<string, boolean>>(new Map())
  const [showMeetingEnded, setShowMeetingEnded] = useState<{ title: string; duration: string; reason: "ended" | "left" | "kicked" } | null>(null)
  const [isEndingMeeting, setIsEndingMeeting] = useState(false)
  const hasEndedRef = useRef(false)

  // Guest / stage system
  const [myRole, setMyRole] = useState<MeetingRole>("participant")
  const [participantRoles, setParticipantRoles] = useState<Map<string, string>>(new Map())
  const [stageRequests, setStageRequests] = useState<Array<{ userId: string; userName: string; userAvatar: string | null }>>([])
  const [hasRequestedStage, setHasRequestedStage] = useState(false)

  // Speaking levels
  const [speakingLevels, setSpeakingLevels] = useState<Map<string, number>>(new Map())
  const [mySpeakingLevel, setMySpeakingLevel] = useState(0)

  // Multi-tab detection
  const [tabConflict, setTabConflict] = useState<string | null>(null)
  const tabChannelRef = useRef<BroadcastChannel | null>(null)
  const tabIdRef = useRef<string>(Math.random().toString(36).slice(2))

  // Staying in the room (2026-12-21): one line of "why that didn't happen" under the top bar.
  const [roomNotice, setRoomNotice] = useState<string | null>(null)
  // Goes up when the room is joined again on a new connection; the effects that read the room reload on it.
  const [roomEpoch, setRoomEpoch] = useState(0)
  const rejoinedAtRef = useRef(0)
  const muteAllHandledAtRef = useRef(0)

  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    setIsMobile(/iPhone|iPad|iPod|Android/i.test(navigator.userAgent))
  }, [])

  // Multi-tab detection: prevent joining same meeting in multiple tabs
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return
    const channel = new BroadcastChannel("meeting-tab-sync")
    tabChannelRef.current = channel

    channel.onmessage = (event) => {
      const { type, meetingId, tabId, userId: msgUserId } = event.data || {}
      
      // Another tab is checking if we're in a meeting
      if (type === "check" && tabId !== tabIdRef.current) {
        if (activeMeetingRef.current && msgUserId === user.id) {
          channel.postMessage({
            type: "occupied",
            meetingId: activeMeetingRef.current.id,
            tabId: tabIdRef.current,
          })
        }
      }
      
      // Another tab responded that they're in a meeting
      if (type === "occupied" && tabId !== tabIdRef.current && meetingId) {
        setTabConflict(meetingId)
      }
      
      // Another tab left the meeting
      if (type === "left" && tabId !== tabIdRef.current) {
        setTabConflict(null)
      }
    }

    return () => {
      channel.close()
      tabChannelRef.current = null
    }
  }, [user.id])

  const localVideoRef = useRef<HTMLVideoElement>(null)
  const isHost = activeMeeting?.hostId === user.id
  const canStart = user.role !== "USER"
  // Learners see their classes; people who can start sessions host interviews and ad-hoc meetings here.
  const pageTitle = canStart ? "Meetings" : "My classes"

  const waitingRef = useRef(waitingForApproval)
  waitingRef.current = waitingForApproval
  const activeMeetingRef = useRef(activeMeeting)
  activeMeetingRef.current = activeMeeting
  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab
  const meetingStartTimeRef = useRef(meetingStartTime)
  meetingStartTimeRef.current = meetingStartTime
  const myRoleRef = useRef(myRole)
  myRoleRef.current = myRole
  const admittedParticipantsRef = useRef(admittedParticipants)
  admittedParticipantsRef.current = admittedParticipants
  const joinRTKRef = useRef<(authToken: string, meetingId?: string, meetingTitle?: string) => Promise<void>>(async () => {})

  /* ── EFFECTS ── */

  // SSE-based instant refresh: invalidate TanStack Query cache on meeting events
  useEffect(() => {
    if (activeMeeting) return
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    function handleMeetingListEvent(evt: Event) {
      const e = (evt as CustomEvent).detail as MeetingEventPayload & { type: string }
      if (!e?.type?.startsWith("meeting:")) return
      const refreshEvents = [
        "meeting:ended",
        "meeting:participant-joined",
        "meeting:participant-left",
        "meeting:admitted",
      ]
      if (refreshEvents.includes(e.type)) {
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: queryKeys.meetings })
          queryClient.invalidateQueries({ queryKey: queryKeys.meetingHistory })
        }, 500)
      }
    }
    window.addEventListener("sse:event", handleMeetingListEvent)

    return () => {
      window.removeEventListener("sse:event", handleMeetingListEvent)
      if (debounceTimer) clearTimeout(debounceTimer)
    }
  }, [activeMeeting, queryClient])

  useEffect(() => {
    const joinId = searchParams.get("join")
    if (!joinId) return
    router.replace("/dashboard/meetings", { scroll: false })
    // A host's reminder link opened days before an interview must not start it: show the time instead.
    // getMyMeetingState mints nothing, unlike getMeetingDetails.
    getMyMeetingState(joinId)
      .catch(() => null)
      .then((res) => {
        const mine = res?.success ? res.data : null
        if (mine?.role === "host" && mine.status === "scheduled" && mine.scheduledAt && !hostMayStart(mine.scheduledAt)) {
          const when = new Date(mine.scheduledAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
          setJoinError(`This meeting starts ${when}. You can open it from here 15 minutes before.`)
          return
        }
        handleJoinByLink(joinId)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // Waiting to be let in: the admit notice rides Ably (off), so read our own row until it changes.
  useEffect(() => {
    if (!waitingForApproval || !waitingMeetingId) return
    const meetingId = waitingMeetingId
    let cancelled = false
    const timer = setInterval(async () => {
      const res = await getMyMeetingState(meetingId).catch(() => null)
      if (cancelled || !res?.success) return
      if (res.data.myStatus === "admitted") {
        setWaitingForApproval(null)
        setWaitingMeetingId(null)
        void handleJoinByLink(meetingId)
      } else if (res.data.myStatus === "declined" || res.data.myStatus === "kicked" || res.data.status === "ended") {
        setWaitingForApproval(null)
        setWaitingMeetingId(null)
        setJoinError("The host didn't let you in, or the class has ended.")
      }
    }, WAITING_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingForApproval, waitingMeetingId])

  useEffect(() => {
    if (!isJoined) return
    const client = rtkClient.client
    if (!client) return
    const raf = requestAnimationFrame(() => {
      if (localVideoRef.current) client.self.registerVideoElement(localVideoRef.current, true)
    })
    return () => cancelAnimationFrame(raf)
  }, [isJoined, isVideoOff, roomEpoch])

  const isScreenShareActive = !!screenSharer
  useEffect(() => {
    setGridPage(0)
  }, [isScreenShareActive])

  useEffect(() => {
    const participantPages = Math.ceil((remoteParticipants.size + 1) / TILES_PER_PAGE)
    const totalSlides = (screenSharer ? 1 : 0) + participantPages
    const maxPage = Math.max(0, totalSlides - 1)
    setGridPage((prev) => Math.min(prev, maxPage))
  }, [remoteParticipants.size, screenSharer])

  useEffect(() => {
    if (activeTab === "chat") setUnreadChat(0)
  }, [chatMessages.length, activeTab])

  /* ── SSE listener ── */
  useEffect(() => {
    function handleSSE(evt: Event) {
      const e = (evt as CustomEvent).detail as MeetingEventPayload & { type: string }
      if (!e?.type?.startsWith("meeting:")) return
      switch (e.type) {
        case "meeting:join-request":
          setPendingRequests((prev) => {
            if (prev.some((r) => r.userId === e.userId)) return prev
            return [
              ...prev,
              {
                userId: e.userId,
                name: e.userName,
                avatar: e.userAvatar,
                role: "participant" as const,
                status: "pending" as const,
              },
            ]
          })
          break
        case "meeting:admitted":
          if (e.authToken && waitingRef.current) {
            setWaitingForApproval(null)
            setSetupMessage("Joining meeting...")
            joinRTKRef.current(e.authToken, e.meetingId, e.meetingTitle)
          }
          break
        case "meeting:declined":
          setWaitingForApproval(null)
          break
        case "meeting:ended":
          if (activeMeetingRef.current && !hasEndedRef.current) handleMeetingEnd("ended")
          break
        case "meeting:kicked":
          if (activeMeetingRef.current && !hasEndedRef.current) handleMeetingEnd("kicked")
          break
        case "meeting:session-replaced":
          // This tab rejoining after a dropped connection looks the same as a join from another device.
          if (rtkClient.status.link !== "ok" || Date.now() - rejoinedAtRef.current < 10_000) break
          // User joined from another device — gracefully close this session
          if (activeMeetingRef.current && !hasEndedRef.current && e.meetingId === activeMeetingRef.current.id) {
            handleMeetingEnd("left")
          }
          break
        case "meeting:hand-raised":
          setRaisedHands((prev) => new Set(prev).add(e.userId))
          playHandRaise()
          break
        case "meeting:hand-lowered":
          setRaisedHands((prev) => {
            const n = new Set(prev)
            n.delete(e.userId)
            return n
          })
          break
        case "meeting:reaction":
          if (e.emoji && e.userId) {
            playReaction()
            const uid = e.userId
            const prevTimer = tileReactionTimers.current.get(uid)
            if (prevTimer) clearTimeout(prevTimer)
            setTileReactions((prev) => new Map(prev).set(uid, e.emoji!))
            const t = setTimeout(() => {
              setTileReactions((prev) => {
                const n = new Map(prev)
                n.delete(uid)
                return n
              })
              tileReactionTimers.current.delete(uid)
            }, 3000)
            tileReactionTimers.current.set(uid, t)
          }
          break
        case "meeting:chat":
          if (e.chatMessage || e.chatImageUrl || e.chatVideoUrl) {
            playChatMessage()
            setChatMessages((prev) => [
              ...prev,
              {
                id: e.chatMessageId || `${Date.now()}-${e.userId}`,
                userId: e.userId,
                userName: e.userName,
                userAvatar: e.userAvatar,
                message: e.chatMessage || "",
                imageUrl: e.chatImageUrl,
                videoUrl: e.chatVideoUrl,
                timestamp: Date.now(),
              },
            ])
            if (activeTabRef.current !== "chat") setUnreadChat((c) => c + 1)
          }
          break
        case "meeting:poll":
          if (e.pollId && e.pollQuestion && e.pollOptions) {
            setPolls((prev) => [
              ...prev,
              {
                id: e.pollId!,
                question: e.pollQuestion!,
                options: e.pollOptions!,
                votes: Object.fromEntries(e.pollOptions!.map((_, i) => [String(i), 0])),
                voters: new Set<string>(),
                voterDetails: {},
                createdBy: e.userId,
                createdByName: e.userName,
              },
            ])
          }
          break
        case "meeting:poll-vote":
          if (e.pollId && e.pollVotes && e.optionIndex !== undefined) {
            setPolls((prev) =>
              prev.map((p) => {
                if (p.id !== e.pollId) return p
                const newVotes = { ...p.votes }
                for (const [key, val] of Object.entries(e.pollVotes!))
                  newVotes[key] = (newVotes[key] || 0) + val
                const newVoters = new Set(p.voters)
                newVoters.add(e.userId)
                
                // Add voter details for the specific option
                const newVoterDetails = { ...p.voterDetails }
                const optionKey = String(e.optionIndex)
                if (!newVoterDetails[optionKey]) {
                  newVoterDetails[optionKey] = []
                }
                // Only add if not already present
                if (!newVoterDetails[optionKey].some(v => v.userId === e.userId)) {
                  newVoterDetails[optionKey] = [
                    ...newVoterDetails[optionKey],
                    {
                      userId: e.userId,
                      userName: e.userName,
                      userAvatar: e.userAvatar,
                    }
                  ]
                }
                
                return { ...p, votes: newVotes, voters: newVoters, voterDetails: newVoterDetails }
              })
            )
          }
          break
        case "meeting:mute-participant": {
          const muteType = (e as MeetingEventPayload & { muteType?: string }).muteType || "audio"
          if (muteType === "audio") {
            rtkClient.micOff().catch(() => {})
            setIsMuted(true)
          } else if (muteType === "video") {
            rtkClient.client?.self.disableVideo().catch(() => {})
            setIsVideoOff(true)
          } else if (muteType === "screenshare") {
            rtkClient.client?.self.disableScreenShare().catch(() => {})
            setIsScreenSharing(false)
            setScreenSharer((prev) => (prev?.isLocal ? null : prev))
          }
          break
        }
        case "meeting:screen-share-permission": {
          const allowed = (e as MeetingEventPayload & { canScreenShare?: boolean }).canScreenShare
          if (allowed === false) {
            // Disable screenshare and stop if active
            rtkClient.client?.self.disableScreenShare().catch(() => {})
            setIsScreenSharing(false)
            setScreenSharer((prev) => (prev?.isLocal ? null : prev))
          }
          break
        }
        case "meeting:stage-request":
          setStageRequests((prev) => {
            if (prev.some((r) => r.userId === e.userId)) return prev
            return [...prev, { userId: e.userId, userName: e.userName, userAvatar: e.userAvatar }]
          })
          break
        case "meeting:stage-request-declined":
          // Guest receives notification that their request was declined
          if (e.userId === user.id) {
            setHasRequestedStage(false)
            // Optionally show a toast or notification here
          }
          break
        case "meeting:stage-request-accepted":
          // Guest receives notification that their request was accepted (role-changed also fires)
          if (e.userId === user.id) {
            setHasRequestedStage(false)
          }
          break
        case "meeting:role-changed": {
          const newRole = (e as MeetingEventPayload & { role?: string }).role
          if (!newRole) break
          // If this is about the local user
          if (e.userId === user.id) {
            setMyRole(newRole as MeetingRole)
            setHasRequestedStage(false)
            if (newRole === "guest") {
              // Force disable audio/video/screenshare when moved to audience
              rtkClient.micOff().catch(() => {})
              rtkClient.client?.self.disableVideo().catch(() => {})
              rtkClient.client?.self.disableScreenShare().catch(() => {})
              setIsMuted(true)
              setIsVideoOff(true)
              setIsScreenSharing(false)
              setScreenSharer((prev) => (prev?.isLocal ? null : prev))
            }
          }
          // Update participant roles map
          setParticipantRoles((prev) => {
            const next = new Map(prev)
            next.set(e.userId, newRole)
            return next
          })
          // Remove from stage requests if they were promoted
          if (newRole === "participant") {
            setStageRequests((prev) => prev.filter((r) => r.userId !== e.userId))
          }
          break
        }
        case "meeting:participant-joined": {
          const joinRole = (e as MeetingEventPayload & { role?: string }).role
          if (joinRole) {
            setParticipantRoles((prev) => {
              const next = new Map(prev)
              next.set(e.userId, joinRole)
              return next
            })
          }
          break
        }
        case "meeting:speaking": {
          const level = (e as MeetingEventPayload & { speakingLevel?: number }).speakingLevel ?? 0
          setSpeakingLevels((prev) => {
            const next = new Map(prev)
            if (level > 0.05) next.set(e.userId, level)
            else next.delete(e.userId)
            return next
          })
          break
        }
      }
    }
    window.addEventListener("sse:event", handleSSE)
    return () => window.removeEventListener("sse:event", handleSSE)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id])

  /* ── Room state without the realtime bus ──
     Ably is disabled company-wide (token requests 403), so "meeting:ended",
     "meeting:kicked" and "meeting:role-changed" never arrive: a student stayed in
     a class the host had ended, a removed student stayed in the room, and a
     student invited to speak stayed muted. While in a room they don't host, the
     client re-reads its own state and replays what the bus would have said
     through the handler above (which ignores repeats when the bus works). */
  const activeMeetingId = activeMeeting?.id ?? null
  useEffect(() => {
    if (!isJoined || !activeMeetingId || isHost) return
    let cancelled = false
    const replay = (detail: { type: MeetingEventPayload["type"]; role?: MeetingRole }) =>
      window.dispatchEvent(
        new CustomEvent("sse:event", {
          detail: { meetingId: activeMeetingId, meetingTitle: "", userId: user.id, userName: "", userAvatar: null, ...detail },
        })
      )
    // undefined until the first read, so a "Mute everyone" from before this person joined is not replayed.
    let seenMuteAll: string | null | undefined
    const timer = setInterval(async () => {
      const res = await getMyMeetingState(activeMeetingId).catch(() => null)
      if (cancelled || !res?.success || hasEndedRef.current || activeMeetingRef.current?.id !== activeMeetingId) return
      const muteAll = res.data.mutedAllAt
      // Already done when it came over the room channel; a second mute 20 s later would cut off someone answering.
      const handled = Date.now() - muteAllHandledAtRef.current < ROOM_STATE_POLL_MS + 5_000
      if (seenMuteAll !== undefined && muteAll && muteAll !== seenMuteAll && !handled) replay({ type: "meeting:mute-participant" })
      seenMuteAll = muteAll
      if (res.data.status === "ended") replay({ type: "meeting:ended" })
      else if (res.data.myStatus === "kicked") replay({ type: "meeting:kicked" })
      else if (res.data.role && res.data.role !== myRoleRef.current) replay({ type: "meeting:role-changed", role: res.data.role })
    }, ROOM_STATE_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [isJoined, activeMeetingId, isHost, user.id])

  /* ── Staying in the room (2026-12-21) ── */
  useRoomLink({
    meetingId: isJoined && activeMeeting ? activeMeeting.id : null,
    onRejoined: ({ micOn, camOn }) => {
      rejoinedAtRef.current = Date.now()
      setIsMuted(!micOn)
      setIsVideoOff(!camOn)
      setIsScreenSharing(false)
      setScreenSharer(null)
      setRemoteParticipants(new Map())
      setRoomEpoch((n) => n + 1)
      setRoomNotice(
        isScreenSharing
          ? "You were reconnected to the class. Share your screen again to keep showing it."
          : "You were reconnected to the class."
      )
    },
    onGaveUp: (reason) => {
      if (reason) return handleMeetingEnd(reason.includes("removed") ? "kicked" : "ended")
      // No ended screen: the class is still on. Back to the lobby, where it sits under Active Meetings.
      resetMeetingState()
      setJoinError("You lost your connection to the class. Check your internet, then join again from Active Meetings.")
    },
  })

  useEffect(() => {
    if (!roomNotice) return
    const t = setTimeout(() => setRoomNotice(null), 8000)
    return () => clearTimeout(t)
  }, [roomNotice])

  useEffect(() => {
    rtkClient.onMicLost = () => {
      setIsMuted(true)
      setRoomNotice("Your microphone stopped, so the class can't hear you. Tap Unmute to turn it back on.")
    }
    return () => {
      rtkClient.onMicLost = null
    }
  }, [])

  // A phone reloads a page it kept in the background for a while. One try at putting the person back
  // in their class; the key is set again by a join that works.
  useEffect(() => {
    const roomId = sessionStorage.getItem(ROOM_KEY)
    if (!roomId || searchParams.get("join") || rtkClient.isInRoom) return
    sessionStorage.removeItem(ROOM_KEY)
    handleJoinByLink(roomId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* Host commands over the room's own channel (see sendHostCommand). Same trust as the whiteboard:
     only a message carrying the host's id counts, and the host ignores its own echo. */
  useEffect(() => {
    if (!isJoined) return
    const onCommand = (...args: unknown[]) => {
      const event = args[0] as { type?: unknown; payload?: Record<string, unknown> } | undefined
      const m = activeMeetingRef.current
      const p = event?.payload
      if (event?.type !== "class:mute" || !p || !m) return
      if (p.by !== m.hostId || m.hostId === user.id) return
      if (p.to !== "all" && p.to !== user.id) return
      if (p.to === "all") muteAllHandledAtRef.current = Date.now()
      window.dispatchEvent(
        new CustomEvent("sse:event", {
          detail: { type: "meeting:mute-participant", meetingId: m.id, meetingTitle: "", userId: m.hostId, userName: "", userAvatar: null, muteType: p.kind },
        })
      )
    }
    rtkClient.on("broadcastedMessage", "broadcast", onCommand)
    return () => rtkClient.off("broadcastedMessage", "broadcast", onCommand)
  }, [isJoined, user.id])

  /* ── RTK event listeners ── */
  useEffect(() => {
    if (!isJoined) return
    const client = rtkClient.client
    if (!client) return

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const joined = client.participants.joined as any
      const existing: Array<{
        id: string
        name: string
        audioEnabled: boolean
        videoEnabled: boolean
        screenShareEnabled?: boolean
        customParticipantId?: string
      }> = []
      if (typeof joined.toArray === "function") existing.push(...joined.toArray())
      else if (typeof joined.forEach === "function")
        joined.forEach((p: (typeof existing)[0]) => existing.push(p))
      else if (typeof joined[Symbol.iterator] === "function") {
        for (const p of joined) existing.push(p)
      }
      if (existing.length > 0) {
        const map = new Map<
          string,
          { name: string; audioEnabled: boolean; videoEnabled: boolean; userId?: string; avatar?: string | null }
        >()
        for (const p of existing) {
          map.set(p.id, {
            name: p.name,
            audioEnabled: p.audioEnabled,
            videoEnabled: p.videoEnabled,
            userId: p.customParticipantId,
            // Set on a rejoin, when the people in the room are already known.
            avatar: admittedParticipantsRef.current?.find((a) => a.userId === p.customParticipantId)?.avatar || null,
          })
          if (p.screenShareEnabled)
            setScreenSharer({ id: p.id, name: p.name, isLocal: false })
        }
        setRemoteParticipants(map)
      }
    } catch (err) {
      console.warn("[Meeting] Error populating existing participants:", err)
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleParticipantJoined = (p: any) => {
      setRemoteParticipants((prev) => {
        const next = new Map(prev)
        // Look up avatar from admitted participants
        const admitted = admittedParticipantsRef.current?.find(
          (a) => a.userId === p.customParticipantId
        )
        console.log("[Meeting] Participant joined:", p.name, "customId:", p.customParticipantId, "avatar:", admitted?.avatar || "NO AVATAR")
        next.set(p.id, {
          name: p.name,
          audioEnabled: p.audioEnabled,
          videoEnabled: p.videoEnabled,
          userId: p.customParticipantId,
          avatar: admitted?.avatar || null,
        })
        return next
      })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleParticipantLeft = (p: any) => {
      setRemoteParticipants((prev) => {
        const n = new Map(prev)
        n.delete(p.id)
        return n
      })
      setScreenSharer((prev) => (prev?.id === p.id ? null : prev))
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleAudioUpdate = (p: any) => {
      const audioEnabled = p.audioEnabled ?? true
      setRemoteParticipants((prev) => {
        const ex = prev.get(p.id)
        if (!ex) {
          // Look up avatar from admitted participants
          const admitted = admittedParticipantsRef.current?.find(
            (a) => a.userId === p.customParticipantId
          )
          return new Map(prev).set(p.id, {
            name: p.name || "Participant",
            audioEnabled,
            videoEnabled: false,
            userId: p.customParticipantId,
            avatar: admitted?.avatar || null,
          })
        }
        const n = new Map(prev)
        n.set(p.id, { ...ex, audioEnabled })
        return n
      })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleVideoUpdate = (p: any) => {
      const videoEnabled = p.videoEnabled ?? true
      setRemoteParticipants((prev) => {
        const ex = prev.get(p.id)
        if (!ex) {
          // Look up avatar from admitted participants
          const admitted = admittedParticipantsRef.current?.find(
            (a) => a.userId === p.customParticipantId
          )
          return new Map(prev).set(p.id, {
            name: p.name || "Participant",
            audioEnabled: false,
            videoEnabled,
            userId: p.customParticipantId,
            avatar: admitted?.avatar || null,
          })
        }
        const n = new Map(prev)
        n.set(p.id, { ...ex, videoEnabled })
        return n
      })
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleScreenShareUpdate = (p: any) => {
      if (p.screenShareEnabled) {
        setScreenSharer({ id: p.id, name: p.name, isLocal: false })
        playScreenShare()
      } else {
        setScreenSharer((prev) => (prev?.id === p.id ? null : prev))
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handleSelfScreenShareUpdate = (payload: any) => {
      if (payload.screenShareEnabled) {
        setIsScreenSharing(true)
        setScreenSharer({
          id: client.self.id,
          name: `${user.firstName} ${user.lastName}`,
          isLocal: true,
        })
        playScreenShare()
      } else {
        setIsScreenSharing(false)
        setScreenSharer((prev) => (prev?.isLocal ? null : prev))
      }
    }

    rtkClient.on("participantJoined", "participants", handleParticipantJoined)
    rtkClient.on("participantLeft", "participants", handleParticipantLeft)
    rtkClient.on("audioUpdate", "participants", handleAudioUpdate)
    rtkClient.on("videoUpdate", "participants", handleVideoUpdate)
    rtkClient.on("screenShareUpdate", "participants", handleScreenShareUpdate)
    rtkClient.on("screenShareUpdate", "self", handleSelfScreenShareUpdate)

    return () => {
      rtkClient.off("participantJoined", "participants", handleParticipantJoined)
      rtkClient.off("participantLeft", "participants", handleParticipantLeft)
      rtkClient.off("audioUpdate", "participants", handleAudioUpdate)
      rtkClient.off("videoUpdate", "participants", handleVideoUpdate)
      rtkClient.off("screenShareUpdate", "participants", handleScreenShareUpdate)
      rtkClient.off("screenShareUpdate", "self", handleSelfScreenShareUpdate)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isJoined, roomEpoch])

  /* ── LOCAL AUDIO LEVEL DETECTION (local-only, no server round trips) ── */
  useEffect(() => {
    if (!isJoined || isMuted || !activeMeeting) return
    let levelTimer: number | undefined
    let audioContext: AudioContext | null = null
    let analyser: AnalyserNode | null = null
    let dataArray: Uint8Array | null = null
    let cancelled = false

    async function setupAudioAnalysis() {
      try {
        // 2026-12-15: read the class's own mic track. A second getUserMedia here kept the
        // microphone open and can silence the first track on iPhones.
        let track = rtkClient.micTrack
        for (let i = 0; !track && !cancelled && i < 20; i++) {
          await new Promise((r) => setTimeout(r, 250))
          track = rtkClient.micTrack
        }
        if (!track || cancelled) return
        audioContext = new AudioContext()
        const stream = new MediaStream([track])
        analyser = audioContext.createAnalyser()
        analyser.fftSize = 256
        const source = audioContext.createMediaStreamSource(stream)
        source.connect(analyser)
        const bufferLength = analyser.frequencyBinCount
        dataArray = new Uint8Array(bufferLength)

        // 2026-12-21: this ran every frame and re-rendered the whole room 60 times a second while
        // unmuted, more than a phone keeps up with. Five steps a second is enough for the ring.
        function tick() {
          if (!analyser || !dataArray || !activeMeetingRef.current) return
          analyser.getByteFrequencyData(dataArray as Uint8Array<ArrayBuffer>)
          const avg = dataArray.reduce((a, b) => a + b, 0) / dataArray.length
          const level = Math.round(Math.min(1, avg / 128) * 10) / 10
          setMySpeakingLevel((prev) => (prev === level ? prev : level))
        }
        levelTimer = window.setInterval(tick, 200)
      } catch (err) {
        console.warn("[Meeting] Audio analysis setup failed:", err)
      }
    }

    setupAudioAnalysis()

    return () => {
      clearInterval(levelTimer)
      cancelled = true
      if (audioContext) audioContext.close().catch(() => {})
      setMySpeakingLevel(0)
    }
  }, [isJoined, isMuted, activeMeeting])

  /* ── HANDLERS ── */

  const joinRTKAndSetup = useCallback(
    async (authToken: string, meetingId?: string, meetingTitle?: string) => {
      try {
        // Start with audio disabled (muted) per muteOnEntry setting
        await rtkClient.init(authToken, { audio: false, video: false }, { roomAudio: true })

        // Start getMeetingDetails in parallel with joinRoom — saves ~100-300ms
        const detailsPromise = meetingId && !activeMeetingRef.current
          ? getMeetingDetails(meetingId)
          : null

        await rtkClient.joinRoom()
        setIsJoined(true)
        setIsMuted(true) // Set UI state to muted to match RTK audio state
        setSetupMessage(null)
        playMeetingJoined()
        let meeting = activeMeetingRef.current

        if (!meeting && meetingId) {
          // Await the pre-started details promise instead of fetching sequentially
          const details = detailsPromise ? await detailsPromise : await getMeetingDetails(meetingId)
          if (details.success && details.meeting) {
            meeting = details.meeting
            setActiveMeeting(meeting)
            setMeetingStartTime(
              details.meeting.startedAt ? new Date(details.meeting.startedAt) : new Date()
            )
            if (details.participants) {
              const admitted = details.participants.filter((p) => p.status === "admitted")
              console.log("[Meeting] Admitted participants:", admitted.map(p => ({ name: p.name, userId: p.userId, hasAvatar: !!p.avatar })))
              setAdmittedParticipants(admitted)
              // Build participant roles map
              const roles = new Map<string, string>()
              for (const p of admitted) roles.set(p.userId, p.role)
              setParticipantRoles(roles)
              // Update existing remote participants with avatar data
              setRemoteParticipants((prev) => {
                const next = new Map(prev)
                console.log("[Meeting] Backfilling avatars for", next.size, "existing participants")
                for (const [id, participant] of next) {
                  if (participant.userId) {
                    const admittedP = admitted.find((a) => a.userId === participant.userId)
                    if (admittedP?.avatar) {
                      console.log("[Meeting] Setting avatar for", participant.name, ":", admittedP.avatar)
                      next.set(id, { ...participant, avatar: admittedP.avatar })
                    } else {
                      console.log("[Meeting] No avatar found for", participant.name, "userId:", participant.userId)
                    }
                  }
                }
                return next
              })
            }
          } else {
            meeting = {
              id: meetingId,
              title: meetingTitle || "Meeting",
              hostId: "",
              hostName: "",
              hostAvatar: null,
              status: "active",
              meetingId,
              participantCount: 1,
              maxParticipants: 50,
              settings: {
                allowScreenShare: true,
                muteOnEntry: true,
                requireApproval: true,
                maxParticipants: 50,
                guestAccess: true,
              },
              createdAt: new Date().toISOString(),
            }
            setActiveMeeting(meeting)
            setMeetingStartTime(new Date())
          }
        }

        if (meeting) {
          sessionStorage.setItem(ROOM_KEY, meeting.id)
          meetingCtx.registerMeeting({
            meetingId: meeting.id,
            title: meeting.title,
            isHost: meeting.hostId === user.id,
            startTime: meeting.startedAt ? new Date(meeting.startedAt) : new Date(),
            participantCount: meeting.participantCount,
          })
        }
      } catch (err) {
        console.error("[Meeting] Failed to join RTK room:", err)
        setSetupMessage(null)
        // 2026-12-09: a room that wouldn't connect left the learner on a blank room with no word
        // (the instructor page already says so).
        setActiveMeeting(null)
        // 2026-12-09: the setup after joinRoom can throw too; don't stay in the room unseen.
        rtkClient.leaveRoom().catch(() => {})
        setIsJoined(false)
        setJoinError("Couldn't connect you to the class room. Check your connection, then try again.")
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meetingCtx.registerMeeting, user.id]
  )

  useEffect(() => {
    joinRTKRef.current = joinRTKAndSetup
  }, [joinRTKAndSetup])

  useEffect(() => {
    if (!activeMeeting || !isJoined) return
    meetingCtx.setMeetingCallbacks({
      onToggleMute: () => {
        const next = !isMuted
        setIsMuted(next)
        if (next) rtkClient.micOff().catch(() => {})
        else rtkClient.micOn().catch(() => {})
        meetingCtx.setMeetingMuted(next)
      },
      // The small floating bar has no room for a confirm, so a host only leaves from it.
      onEndMeeting: () => (isHost ? handleHostLeave() : handleEndMeeting()),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMeeting, isJoined, isMuted])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    meetingCtx.setMeetingMuted(isMuted)
  }, [isMuted])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (activeMeeting)
      meetingCtx.updateMeeting({ participantCount: remoteParticipants.size + 1 })
  }, [remoteParticipants.size, activeMeeting])

  /* Reconnect to existing meeting when navigating back — instant restore */
  useEffect(() => {
    if (activeMeeting || !meetingCtx.hasActiveMeeting) return
    if (!rtkClient.isInRoom || !rtkClient.client) return
    const info = meetingCtx.activeMeetingInfo
    if (!info) return

    // Immediately restore — RTK is already connected, no loading state needed
    meetingCtx.setMinimized(false)
    setActiveMeeting({
      id: info.meetingId,
      title: info.title,
      hostId: info.isHost ? user.id : "",
      hostName: info.isHost ? `${user.firstName} ${user.lastName}` : "",
      hostAvatar: info.isHost ? user.avatarUrl : null,
      status: "active",
      meetingId: info.meetingId,
      participantCount: info.participantCount,
      maxParticipants: 50,
      settings: {
        allowScreenShare: true,
        muteOnEntry: true,
        requireApproval: true,
        maxParticipants: 50,
        guestAccess: true,
      },
      createdAt: new Date().toISOString(),
    })
    setMeetingStartTime(info.startTime)
    setIsJoined(true)
    // The buttons start from their defaults on a fresh page: show what the mic and camera really are.
    setIsMuted(!rtkClient.micTrack)
    setIsVideoOff(!rtkClient.client.self.videoEnabled)

    // Silently fetch full details in background
    getMeetingDetails(info.meetingId).then((details) => {
      if (details.success && details.meeting) {
        setActiveMeeting(details.meeting)
        if (details.participants) {
          const admitted = details.participants.filter((p) => p.status === "admitted")
          setAdmittedParticipants(admitted)
          const roles = new Map<string, string>()
          for (const p of admitted) {
            roles.set(p.userId, p.role)
            if (p.userId === user.id) setMyRole(p.role as MeetingRole)
          }
          setParticipantRoles(roles)
        }
      } else {
        // Meeting no longer exists — clean up
        meetingCtx.unregisterMeeting()
        rtkClient.leaveRoom().catch(() => {})
        setActiveMeeting(null)
        setIsJoined(false)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleCreate(title: string) {
    setShowCreate(false)
    // A second room would init the video client again under a live (or minimised) class.
    if (rtkClient.isInRoom && (activeMeetingRef.current || meetingCtx.activeMeetingInfo)) {
      setJoinError("Leave your current class first")
      return
    }
    setSetupMessage("Setting up your meeting...")
    playMeetingCreating()
    // A dropped connection throws; read it as a refusal so the setup overlay clears.
    const result = await createMeeting(title).catch(() => ({ success: false, error: NETWORK_ERROR }) as Awaited<ReturnType<typeof createMeeting>>)
    if (result.success && result.meeting && result.authToken) {
      setActiveMeeting(result.meeting)
      setMyRole("host")
      setMeetingStartTime(
        result.meeting.startedAt ? new Date(result.meeting.startedAt) : new Date()
      )
      await joinRTKAndSetup(result.authToken)
    } else {
      setSetupMessage(null)
      // Say why, instead of closing the dialog onto nothing.
      setJoinError(result.error ?? "Couldn't start the meeting. Try again in a moment.")
    }
  }

  /** True when a room is open: the same class is brought back on screen, another class is refused. */
  function refuseIfInRoom(meetingId: string): boolean {
    const openId = activeMeetingRef.current?.id ?? meetingCtx.activeMeetingInfo?.meetingId
    // No class on screen to leave (the page lost it): join as before, which replaces the stale room.
    if (!rtkClient.isInRoom || !openId) return false
    if (openId === meetingId) meetingCtx.setMinimized(false)
    else setJoinError("Leave your current class first")
    return true
  }

  async function handleJoinByLink(meetingId: string) {
    setJoinError(null)
    // Check if already in this meeting in another tab
    if (tabChannelRef.current) {
      const isOccupied = await new Promise<boolean>((resolve) => {
        let resolved = false
        const timeout = setTimeout(() => {
          if (!resolved) {
            resolved = true
            resolve(false)
          }
        }, 150)
        
        const handleResponse = (event: MessageEvent) => {
          const { type, tabId } = event.data || {}
          if (type === "occupied" && tabId !== tabIdRef.current) {
            clearTimeout(timeout)
            if (!resolved) {
              resolved = true
              resolve(true)
            }
          }
        }
        
        tabChannelRef.current!.addEventListener("message", handleResponse)
        tabChannelRef.current!.postMessage({
          type: "check",
          meetingId,
          tabId: tabIdRef.current,
          userId: user.id,
        })
        
        // Cleanup listener after timeout
        setTimeout(() => {
          tabChannelRef.current?.removeEventListener("message", handleResponse)
        }, 200)
      })
      
      if (isOccupied) {
        setTabConflict(meetingId)
        return
      }
    }
    
    if (refuseIfInRoom(meetingId)) return
    setSetupMessage("Joining meeting...")
    const result = await joinMeeting(meetingId).catch(() => ({ success: false, error: NETWORK_ERROR }) as Awaited<ReturnType<typeof joinMeeting>>)
    if (result.success) {
      if (result.requiresApproval) {
        setSetupMessage(null)
        setWaitingForApproval(result.meeting?.title || "Meeting")
        setWaitingMeetingId(meetingId)
        return
      }
      if (result.authToken && result.meeting) {
        const role = (result as { role?: MeetingRole }).role
        setMyRole(role || (result.meeting.hostId === user.id ? "host" : "participant"))
        if (role === "guest") {
          // Guests join muted with no video
          setIsMuted(true)
          setIsVideoOff(true)
        }
        setActiveMeeting(result.meeting)
        setMeetingStartTime(
          result.meeting.startedAt ? new Date(result.meeting.startedAt) : new Date()
        )
        await joinRTKAndSetup(result.authToken)
        // Enforce RTK-level audio/video disable for guests after joining
        if (role === "guest") {
          rtkClient.micOff().catch(() => {})
          rtkClient.client?.self.disableVideo().catch(() => {})
        }
        // Broadcast to other tabs that we've joined
        tabChannelRef.current?.postMessage({
          type: "joined",
          meetingId: result.meeting.id,
          tabId: tabIdRef.current,
        })
      }
    } else {
      setSetupMessage(null)
      setJoinError(joinErrorMessage(result))
    }
  }

  async function handleRejoin(meeting: MeetingWithDetails) {
    setJoinError(null)
    if (refuseIfInRoom(meeting.id)) return
    setSetupMessage("Connecting...")
    const result = await joinMeeting(meeting.id).catch(() => ({ success: false, error: NETWORK_ERROR }) as Awaited<ReturnType<typeof joinMeeting>>)
    if (result.success) {
      if (result.requiresApproval) {
        setSetupMessage(null)
        setWaitingForApproval(result.meeting?.title || meeting.title)
        setWaitingMeetingId(meeting.id)
        return
      }
      if (result.authToken && result.meeting) {
        const role = (result as { role?: MeetingRole }).role
        setMyRole(role || (result.meeting.hostId === user.id ? "host" : "participant"))
        if (role === "guest") {
          setIsMuted(true)
          setIsVideoOff(true)
        }
        setActiveMeeting(result.meeting)
        setMeetingStartTime(
          result.meeting.startedAt ? new Date(result.meeting.startedAt) : new Date()
        )
        await joinRTKAndSetup(result.authToken)
        // Enforce RTK-level audio/video disable for guests after joining
        if (role === "guest") {
          rtkClient.micOff().catch(() => {})
          rtkClient.client?.self.disableVideo().catch(() => {})
        }
        const details = await getMeetingDetails(meeting.id)
        if (details.success && details.participants) {
          const admitted = details.participants.filter((p) => p.status === "admitted")
          setAdmittedParticipants(admitted)
          const roles = new Map<string, string>()
          for (const p of admitted) roles.set(p.userId, p.role)
          setParticipantRoles(roles)
        }
      }
    } else {
      setSetupMessage(null)
      setJoinError(joinErrorMessage(result))
    }
  }

  function resetMeetingState() {
    // Broadcast to other tabs that we've left
    tabChannelRef.current?.postMessage({
      type: "left",
      tabId: tabIdRef.current,
    })
    rtkClient.leaveRoom().catch(() => {})
    sessionStorage.removeItem(ROOM_KEY)
    setRoomNotice(null)
    meetingCtx.unregisterMeeting()
    setActiveMeeting(null)
    setIsJoined(false)
    setRemoteParticipants(new Map())
    setIsMuted(false)
    setIsVideoOff(true)
    setIsScreenSharing(false)
    setScreenSharer(null)
    setPendingRequests([])
    setAdmittedParticipants([])
    setSetupMessage(null)
    setRaisedHands(new Set())
    setMyHandRaised(false)
    setTileReactions(new Map())
    tileReactionTimers.current.forEach((t) => clearTimeout(t))
    tileReactionTimers.current.clear()
    setGridPage(0)
    setActiveTab(null)
    setChatMessages([])
    setChatInput("")
    setUnreadChat(0)
    setPolls([])
    setShowCreatePoll(false)
    setMyVotes(new Set())
    setScreenSharePermissions(new Map())
    setSpeakingLevels(new Map())
    setMySpeakingLevel(0)
    setMyRole("participant")
    setParticipantRoles(new Map())
    setStageRequests([])
    setHasRequestedStage(false)
    // Refresh meetings list after state is cleared
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: queryKeys.meetings })
      queryClient.invalidateQueries({ queryKey: queryKeys.meetingHistory })
    }, 100)
  }

  function handleMeetingEnd(reason: "ended" | "left" | "kicked" = "ended") {
    if (hasEndedRef.current) return
    hasEndedRef.current = true
    const title = activeMeetingRef.current?.title || "Meeting"
    const start = meetingStartTimeRef.current
    let duration = ""
    if (start) {
      const secs = Math.max(0, Math.floor((Date.now() - start.getTime()) / 1000))
      const mm = Math.floor(secs / 60)
      const ss = secs % 60
      duration = mm > 0 ? `${mm}m ${ss}s` : `${ss}s`
    }
    playMeetingEnded()
    resetMeetingState()
    setIsEndingMeeting(false)
    setShowMeetingEnded({ title, duration, reason })
  }

  async function handleEndMeeting() {
    if (!activeMeeting || isEndingMeeting) return
    setIsEndingMeeting(true)
    // Capture values before resetting state
    const meetingId = activeMeeting.id
    const wasHost = isHost
    // Clean up locally FIRST — instant UI response
    handleMeetingEnd(wasHost ? "ended" : "left")
    // Fire-and-forget server notification — don't block UI
    try {
      if (wasHost) endMeetingAction(meetingId).catch(() => {})
      else leaveMeeting(meetingId).catch(() => {})
    } catch {
      /* noop */
    }
  }

  // 2026-12-13: the host steps out and the class stays live; they rejoin from the list.
  function handleHostLeave() {
    if (!activeMeeting || isEndingMeeting) return
    const meetingId = activeMeeting.id
    handleMeetingEnd("left")
    leaveMeeting(meetingId).catch(() => {})
  }

  async function toggleMute() {
    // Guests cannot unmute - audio is disabled until promoted to stage
    // 2026-12-11: no longer blocked. Learners in a class could hear the tutor but never answer.
    const next = !isMuted
    setIsMuted(next)
    try {
      if (next) await rtkClient.micOff()
      else await rtkClient.micOn()
    } catch (e) {
      console.error("Toggle mute:", e)
      setIsMuted(!next) // blocked mic: don't show "on" when nobody can hear
      if (!next) {
        setRoomNotice("Your microphone is blocked or in use by another app. Allow the microphone for this site in your browser, then tap Unmute again.")
      }
    }
  }

  async function toggleVideo() {
    // Guests cannot enable video - video is disabled until promoted to stage
    if (myRole === "guest" && isVideoOff) return
    const next = !isVideoOff
    setIsVideoOff(next)
    try {
      if (next) {
        await rtkClient.client?.self.disableVideo()
      } else {
        await rtkClient.client?.self.enableVideo()
        requestAnimationFrame(() => {
          if (localVideoRef.current)
            rtkClient.client?.self.registerVideoElement(localVideoRef.current, true)
        })
      }
    } catch (e) {
      console.error("Toggle video:", e)
      setIsVideoOff(!next)
      // Camera refused (blocked, or in use by another app): say so, as the microphone does.
      if (!next) setRoomNotice("Your camera is blocked or in use by another app. Allow the camera for this site in your browser, then tap Start again.")
    }
  }

  async function toggleScreenShare() {
    try {
      if (isScreenSharing) return await rtkClient.client?.self.disableScreenShare()
      // Android browsers have no screen sharing at all; iPhones and iPads have it from iOS 27.
      if (typeof navigator.mediaDevices?.getDisplayMedia !== "function") return setRoomNotice(NO_SHARE_NOTICE)
      await rtkClient.client?.self.enableScreenShare()
      // The SDK swallows a refusal. On a computer that is the person closing the picker; on a phone it is the browser.
      if (isMobile && !rtkClient.client?.self.screenShareEnabled) setRoomNotice(NO_SHARE_NOTICE)
    } catch (e) {
      console.error("Screen share:", e)
    }
  }

  async function toggleLoudspeaker() {
    const next = !isLoudspeaker
    // Phones name their outputs ("Speakerphone", "Headset earpiece"). Pick by name; a browser that
    // hides them keeps choosing for itself. The label flips only once the output really switched.
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
    const wanted = next ? /speaker/i : /earpiece|receiver/i
    const target = devices.find((d) => d.kind === "audiooutput" && wanted.test(d.label))
    if (!target) {
      setRoomNotice(next ? "This device doesn't offer a speaker to switch to." : "This device doesn't offer an earpiece to switch to.")
      return
    }
    rtkClient.setSpeaker(target.deviceId)
    setIsLoudspeaker(next)
  }

  async function handleAdmit(userId: string) {
    if (!activeMeeting) return
    await admitParticipant(activeMeeting.id, userId)
    setPendingRequests((prev) => prev.filter((r) => r.userId !== userId))
  }

  async function handleDecline(userId: string) {
    if (!activeMeeting) return
    await declineParticipant(activeMeeting.id, userId)
    setPendingRequests((prev) => prev.filter((r) => r.userId !== userId))
  }

  async function handleToggleHand() {
    if (!activeMeeting) return
    const next = !myHandRaised
    setMyHandRaised(next)
    if (next) playHandRaise()
    rtkClient.relay((await toggleHandRaise(activeMeeting.id, next)).relay)
  }

  async function handleReaction(reactionId: string) {
    if (!activeMeeting) return
    setShowReactionPicker(false)
    playReaction()
    const existingTimer = tileReactionTimers.current.get(user.id)
    if (existingTimer) clearTimeout(existingTimer)
    setTileReactions((prev) => new Map(prev).set(user.id, reactionId))
    const timer = setTimeout(() => {
      setTileReactions((prev) => {
        const n = new Map(prev)
        n.delete(user.id)
        return n
      })
      tileReactionTimers.current.delete(user.id)
    }, 3000)
    tileReactionTimers.current.set(user.id, timer)
    rtkClient.relay((await sendReaction(activeMeeting.id, reactionId)).relay)
  }

  function copyMeetingLink() {
    if (!activeMeeting) return
    // Only say "Copied" when the browser really copied it (it refuses without permission).
    navigator.clipboard
      .writeText(`${window.location.origin}/dashboard/meetings?join=${activeMeeting.id}`)
      .then(() => {
        setCopiedLink(true)
        setTimeout(() => setCopiedLink(false), 2000)
      })
      .catch(() => {})
  }

  async function handleKick(userId: string) {
    if (activeMeeting) await kickParticipant(activeMeeting.id, userId)
  }

  // 2026-12-21: host commands go over the room's own channel first. The realtime bus is down, so
  // "Mute everyone" waited for each student's 20-second poll and muting one person never arrived.
  // The server call after it stays as the fallback for anyone who missed the message.
  function sendHostCommand(to: string, kind: "audio" | "video" | "screenshare") {
    rtkClient.client?.participants.broadcastMessage("class:mute", { by: user.id, to, kind }).catch(() => {})
  }

  async function handleMuteParticipant(userId: string, muteType: "audio" | "video" | "screenshare" = "audio") {
    if (!activeMeeting) return
    sendHostCommand(userId, muteType)
    await muteParticipant(activeMeeting.id, userId, muteType)
  }

  async function handleMuteAll() {
    if (!activeMeeting) return
    sendHostCommand("all", "audio")
    await muteAllParticipants(activeMeeting.id)
  }

  async function handleToggleScreenSharePerm(userId: string) {
    if (!activeMeeting) return
    const current = screenSharePermissions.get(userId) ?? true
    const next = !current
    setScreenSharePermissions((prev) => new Map(prev).set(userId, next))
    rtkClient.relay((await toggleScreenSharePermission(activeMeeting.id, userId, next)).relay)
  }

  async function handleSendChat() {
    if (!activeMeeting || !chatInput.trim()) return
    const msg = chatInput.trim()
    setChatInput("")
    setChatMessages((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${user.id}`,
        userId: user.id,
        userName: `${user.firstName} ${user.lastName}`,
        userAvatar: user.avatarUrl,
        message: msg,
        timestamp: Date.now(),
      },
    ])
    rtkClient.relay((await sendMeetingChat(activeMeeting.id, msg)).relay)
  }

  async function handleCreatePoll() {
    if (!activeMeeting || !pollQuestion.trim() || pollOptions.filter((o) => o.trim()).length < 2)
      return
    const opts = pollOptions.filter((o) => o.trim())
    const pollId = `poll-${Date.now()}-${user.id}`
    setPolls((prev) => [
      ...prev,
      {
        id: pollId,
        question: pollQuestion,
        options: opts,
        votes: Object.fromEntries(opts.map((_, i) => [String(i), 0])),
        voters: new Set<string>(),
        voterDetails: {},
        createdBy: user.id,
        createdByName: `${user.firstName} ${user.lastName}`,
      },
    ])
    setShowCreatePoll(false)
    const q = pollQuestion
    setPollQuestion("")
    setPollOptions(["", ""])
    rtkClient.relay((await createMeetingPoll(activeMeeting.id, q, opts, pollId)).relay)
  }

  async function handleVotePoll(pollId: string, optionIndex: number) {
    if (!activeMeeting || myVotes.has(pollId)) return
    setMyVotes((prev) => new Set(prev).add(pollId))
    
    const voter: PollVoter = {
      userId: user.id,
      userName: `${user.firstName} ${user.lastName}`,
      userAvatar: user.avatarUrl,
    }
    
    setPolls((prev) =>
      prev.map((p) => {
        if (p.id !== pollId) return p
        const newVotes = { ...p.votes }
        newVotes[String(optionIndex)] = (newVotes[String(optionIndex)] || 0) + 1
        const newVoters = new Set(p.voters)
        newVoters.add(user.id)
        
        // Add voter details
        const newVoterDetails = { ...p.voterDetails }
        const optionKey = String(optionIndex)
        if (!newVoterDetails[optionKey]) {
          newVoterDetails[optionKey] = []
        }
        newVoterDetails[optionKey] = [...newVoterDetails[optionKey], voter]
        
        return { ...p, votes: newVotes, voters: newVoters, voterDetails: newVoterDetails }
      })
    )
    rtkClient.relay((await voteMeetingPoll(activeMeeting.id, pollId, optionIndex)).relay)
  }

  async function handleDeleteHistory(meetingId: string) {
    // The row leaves only once the server has deleted it; a refusal (a course class is kept) says why.
    const result = await deleteMeetingHistory(meetingId).catch(() => ({ success: false, error: NETWORK_ERROR }))
    if (!result.success) {
      setJoinError(result.error ?? "Couldn't delete this class from your history.")
      return
    }
    queryClient.setQueryData<MeetingHistoryEntry[]>(queryKeys.meetingHistory, (old) =>
      old ? old.filter((h) => h.id !== meetingId) : []
    )
    queryClient.invalidateQueries({ queryKey: queryKeys.meetingHistory })
  }

  async function handleRequestStage() {
    if (!activeMeeting || hasRequestedStage) return
    setHasRequestedStage(true)
    rtkClient.relay((await requestStage(activeMeeting.id)).relay)
  }

  async function handleInviteToStage(userId: string) {
    if (!activeMeeting) return
    setParticipantRoles((prev) => new Map(prev).set(userId, "participant"))
    setStageRequests((prev) => prev.filter((r) => r.userId !== userId))
    await inviteToStage(activeMeeting.id, userId)
  }

  async function handleRemoveFromStage(userId: string) {
    if (!activeMeeting) return
    setParticipantRoles((prev) => new Map(prev).set(userId, "guest"))
    await removeFromStage(activeMeeting.id, userId)
  }

  async function handleAcceptStageRequest(userId: string) {
    if (!activeMeeting) return
    setStageRequests((prev) => prev.filter((r) => r.userId !== userId))
    rtkClient.relay((await acceptStageRequest(activeMeeting.id, userId)).relay)
  }

  async function handleDeclineStageRequest(userId: string) {
    if (!activeMeeting) return
    setStageRequests((prev) => prev.filter((r) => r.userId !== userId))
    rtkClient.relay((await declineStageRequest(activeMeeting.id, userId)).relay)
  }

  /* ── RENDER: MEETING ENDED ── */
  if (showMeetingEnded) {
    return (
      <MeetingEndedScreen
        meetingTitle={showMeetingEnded.title}
        duration={showMeetingEnded.duration}
        reason={showMeetingEnded.reason}
        onReturn={() => {
          hasEndedRef.current = false
          setShowMeetingEnded(null)
        }}
      />
    )
  }

  /* ── RENDER: ACTIVE MEETING ── */
  if (activeMeeting && isJoined && !meetingCtx.isMinimized) {
    const totalParticipants = remoteParticipants.size + 1
    const hasScreenShare = !!screenSharer

    // Split participants into stage and audience based on roles
    const isOnStage = (rtkId: string) => {
      const uid = remoteParticipants.get(rtkId)?.userId
      if (!uid) return true // unknown = assume stage
      const role = participantRoles.get(uid) || "participant"
      return role !== "guest"
    }
    const stageRemoteIds = Array.from(remoteParticipants.keys()).filter(isOnStage)
    const audienceRemoteIds = Array.from(remoteParticipants.keys()).filter((id) => !isOnStage(id))
    const localIsOnStage = myRole !== "guest"

    const allGridEntries: Array<{ id: string; isLocal: boolean }> = [
      ...(localIsOnStage ? [{ id: "local", isLocal: true }] : []),
      ...stageRemoteIds.map((id) => ({ id, isLocal: false })),
    ]

    type Slide =
      | { type: "screenshare" }
      | { type: "participants"; entries: typeof allGridEntries }
    const slides: Slide[] = []
    if (hasScreenShare) slides.push({ type: "screenshare" })
    for (let i = 0; i < allGridEntries.length; i += TILES_PER_PAGE)
      slides.push({ type: "participants", entries: allGridEntries.slice(i, i + TILES_PER_PAGE) })

    const totalSlideCount = slides.length
    const currentSlide = Math.min(gridPage, Math.max(0, totalSlideCount - 1))
    const activeSlide = slides[currentSlide]
    const panelOpen = activeTab !== null

    return (
      <div className="fixed inset-0 z-50 flex flex-col bg-ws-page overflow-hidden">
        <style>{"nav.safe-area-bottom { display: none !important; }"}</style>

        {/* The room's sound plays from lib/rtk-client.ts, not from this screen, so it survives a minimise. */}
        {roomNotice && <RoomNotice message={roomNotice} onDismiss={() => setRoomNotice(null)} />}

        {/* Top bar */}
        <div className="relative z-10 flex items-center justify-between px-4 py-2 bg-transparent">
          <div className="flex items-center gap-2.5">
            <span className="text-foreground font-semibold text-sm truncate max-w-40">
              {activeMeeting.title}
            </span>
            <span className="text-muted-foreground/40">·</span>
            <MeetingTimer startTime={meetingStartTime} />
            <span className="text-muted-foreground/40">·</span>
            <span className="text-muted-foreground text-xs">{totalParticipants}</span>
            
            {/* Desktop carousel controls */}
            {totalSlideCount > 1 && (
              <>
                <span className="text-muted-foreground/40 hidden md:block">·</span>
                <div className="hidden md:flex items-center gap-2">
                  <button
                    onClick={() => setGridPage(Math.max(0, currentSlide - 1))}
                    disabled={currentSlide === 0}
                    className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted transition-colors disabled:opacity-30 disabled:pointer-events-none"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
                  </button>
                  <div className="flex gap-1.5">
                    {slides.map((slide, i) => (
                      <button
                        key={i}
                        onClick={() => setGridPage(i)}
                        className={cn(
                          "h-1.5 rounded-full transition-all duration-[var(--ws-motion-base)]",
                          i === currentSlide
                            ? slide.type === "screenshare"
                              ? "bg-ws-success w-4"
                              : "bg-foreground w-4"
                            : "bg-foreground/30 hover:bg-foreground/50 w-1.5"
                        )}
                      />
                    ))}
                  </div>
                  <button
                    onClick={() => setGridPage(Math.min(totalSlideCount - 1, currentSlide + 1))}
                    disabled={currentSlide === totalSlideCount - 1}
                    className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-muted transition-colors disabled:opacity-30 disabled:pointer-events-none"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6"/></svg>
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* 2026-12-13: host only. Students must not hand the class link around. */}
            {isHost && (
              <button
                onClick={copyMeetingLink}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground transition-colors border border-ws-hairline"
              >
                <RenderIcon icon={copiedLink ? CircleCheckIcon : LinkIcon}  size={12} />
                {copiedLink ? "Copied!" : "Invite"}
              </button>
            )}
            <button
              onClick={() => meetingCtx.setMinimized(true)}
              className="flex items-center justify-center w-8 h-8 rounded-full text-muted-foreground hover:text-foreground hover:bg-white/10 transition-colors"
              title="Minimize meeting"
            >
              <Minimize2Icon  size={14} />
            </button>
          </div>
        </div>

        {/* Pending admission requests */}
        {isHost && pendingRequests.length > 0 && (
          <div className="relative z-10 px-4 pb-1">
            <div className="flex flex-col gap-1.5">
              {pendingRequests.map((req) => (
                <div
                  key={req.userId}
                  className="flex items-center gap-3 px-4 py-2 rounded-lg bg-ws-warning/8 dark:bg-ws-warning/6 border border-ws-warning/15 animate-in fade-in slide-in-from-top-2 duration-[var(--ws-motion-base)]"
                >
                  <Avatar className="w-7 h-7 shrink-0">
                    {req.avatar && <AvatarImage src={req.avatar} alt={req.name} />}
                    <AvatarFallback className="text-[9px] bg-ws-warning/15 text-ws-warning dark:text-ws-warning">
                      {req.name
                        .split(" ")
                        .map((n) => n[0])
                        .join("")
                        .toUpperCase()
                        .slice(0, 2)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="text-sm text-foreground font-medium flex-1 truncate">
                    {req.name}{" "}
                    <span className="text-muted-foreground font-normal">wants to join</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleAdmit(req.userId)}
                      className="h-7 px-3 rounded-lg text-xs font-medium bg-ws-success text-white hover:bg-ws-success/90 transition-colors"
                    >
                      Admit
                    </button>
                    <button
                      onClick={() => handleDecline(req.userId)}
                      className="h-7 px-3 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Video area */}
        <div
          className="relative flex-1 p-2 pb-36 md:p-3 overflow-hidden flex flex-col gap-1.5"
          onTouchStart={(e) => {
            const touch = e.touches[0]
            swipeTouchRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() }
          }}
          onTouchEnd={(e) => {
            if (!swipeTouchRef.current || totalSlideCount <= 1) return
            const touch = e.changedTouches[0]
            const dx = touch.clientX - swipeTouchRef.current.x
            const dy = touch.clientY - swipeTouchRef.current.y
            const dt = Date.now() - swipeTouchRef.current.time
            swipeTouchRef.current = null
            // Must be horizontal swipe (more X than Y), min 50px, within 500ms
            if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 50 && dt < 500) {
              if (dx < 0 && currentSlide < totalSlideCount - 1) setGridPage(currentSlide + 1)
              else if (dx > 0 && currentSlide > 0) setGridPage(currentSlide - 1)
            }
          }}
        >
          <div className="relative flex-1 flex flex-col gap-2">
            {/* Mobile prev/next arrows overlaid on sides */}
            {totalSlideCount > 1 && (
              <>
                <button
                  onClick={() => setGridPage(Math.max(0, currentSlide - 1))}
                  disabled={currentSlide === 0}
                  className="ws-touch-target md:hidden flex absolute left-0 top-1/2 -translate-y-1/2 z-20 h-8 w-8 items-center justify-center rounded-full bg-ws-surface border border-ws-hairline text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors disabled:opacity-0 disabled:pointer-events-none"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
                </button>
                <button
                  onClick={() => setGridPage(Math.min(totalSlideCount - 1, currentSlide + 1))}
                  disabled={currentSlide === totalSlideCount - 1}
                  className="ws-touch-target md:hidden flex absolute right-0 top-1/2 -translate-y-1/2 z-20 h-8 w-8 items-center justify-center rounded-full bg-ws-surface border border-ws-hairline text-muted-foreground hover:text-foreground hover:bg-background/80 transition-colors disabled:opacity-0 disabled:pointer-events-none"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M9 18l6-6-6-6"/></svg>
                </button>
              </>
            )}

            {/* Whiteboard: the host's toggle + a panel over the stage (components/meetings/whiteboard.tsx). */}
            <Whiteboard
              key={activeMeeting.id}
              meetingId={activeMeeting.id}
              hostUserId={activeMeeting.hostId}
              isHost={isHost ?? false}
            />

            {activeSlide?.type === "screenshare" ? (
              <ScreenShareView
                participantId={screenSharer!.id}
                participantName={screenSharer!.name}
                isLocal={screenSharer!.isLocal}
              />
            ) : activeSlide?.type === "participants" ? (
              <div
                className={cn(
                  "grid gap-2 md:gap-3 flex-1",
                  activeSlide.entries.length === 1 && "grid-cols-1 grid-rows-1",
                  activeSlide.entries.length === 2 && "grid-cols-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1",
                  activeSlide.entries.length === 3 && "grid-cols-2 grid-rows-2 [&>*:last-child]:col-span-2 md:[&>*:last-child]:col-span-1 md:grid-cols-3 md:grid-rows-1",
                  activeSlide.entries.length >= 4 && "grid-cols-2 grid-rows-2"
                )}
              >
                {activeSlide.entries.map((entry) =>
                  entry.isLocal ? (
                    <ParticipantTile
                      key="local"
                      name={`${user.firstName} ${user.lastName}`}
                      avatar={user.avatarUrl}
                      isMuted={isMuted}
                      isVideoOff={isVideoOff}
                      isLocal
                      handRaised={myHandRaised}
                      reactionId={tileReactions.get(user.id) || null}
                      speakingLevel={mySpeakingLevel}
                      videoRef={localVideoRef}
                    />
                  ) : (
                    (() => {
                      const participant = remoteParticipants.get(entry.id)!
                      const uid = participant.userId || entry.id
                      return (
                        <RemoteParticipantTile
                          key={entry.id}
                          participantId={entry.id}
                          participant={participant}
                          handRaised={raisedHands.has(uid)}
                          reactionId={tileReactions.get(uid) || null}
                          speakingLevel={speakingLevels.get(uid) || 0}
                        />
                      )
                    })()
                  )
                )}
              </div>
            ) : null}

            {/* Slide dots (mobile only) */}
            {totalSlideCount > 1 && (
              <div className="md:hidden flex gap-1.5 justify-center py-1">
                {slides.map((slide, i) => (
                  <button
                    key={i}
                    onClick={() => setGridPage(i)}
                    className={cn(
                      "h-1.5 rounded-full transition-all duration-[var(--ws-motion-base)]",
                      i === currentSlide
                        ? slide.type === "screenshare"
                          ? "bg-ws-success w-4"
                          : "bg-foreground w-4"
                        : "bg-foreground/30 hover:bg-foreground/50 w-1.5"
                    )}
                  />
                ))}
              </div>
            )}

            {/* Audience strip - shows guests watching */}
            {(audienceRemoteIds.length > 0 || !localIsOnStage) && (
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-muted/30 border border-ws-hairline">
                <div className="flex -space-x-2 overflow-hidden">
                  {!localIsOnStage && (
                    <Avatar className="w-6 h-6 border-2 border-background shrink-0 ring-1 ring-background">
                      {user.avatarUrl && <AvatarImage src={user.avatarUrl} />}
                      <AvatarFallback className="text-[8px] bg-primary/10 text-primary">
                        {user.firstName?.[0]}{user.lastName?.[0]}
                      </AvatarFallback>
                    </Avatar>
                  )}
                  {audienceRemoteIds.slice(0, 6).map((rtkId) => {
                    const p = remoteParticipants.get(rtkId)
                    const admitted = admittedParticipants.find((ap) => {
                      const rp = remoteParticipants.get(rtkId)
                      return rp?.userId && ap.userId === rp.userId
                    })
                    return (
                      <Avatar key={rtkId} className="w-6 h-6 border-2 border-background shrink-0 ring-1 ring-background">
                        {admitted?.avatar && <AvatarImage src={admitted.avatar} />}
                        <AvatarFallback className="text-[8px] bg-muted-foreground/10 text-muted-foreground">
                          {p?.name?.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?"}
                        </AvatarFallback>
                      </Avatar>
                    )
                  })}
                  {audienceRemoteIds.length + (localIsOnStage ? 0 : 1) > 6 && (
                    <div className="flex items-center justify-center w-6 h-6 rounded-full border-2 border-background bg-muted text-[8px] font-semibold text-muted-foreground shrink-0">
                      +{audienceRemoteIds.length + (localIsOnStage ? 0 : 1) - 6}
                    </div>
                  )}
                </div>
                <span className="text-[11px] text-muted-foreground font-medium">
                  {audienceRemoteIds.length + (localIsOnStage ? 0 : 1)} watching
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Side panel */}
        {panelOpen && activeTab && (
          <MeetingSidePanel
            activeTab={activeTab}
            onTabChange={setActiveTab}
            unreadChat={unreadChat}
            userId={user.id}
            userName={`${user.firstName} ${user.lastName}`}
            userAvatar={user.avatarUrl}
            isHost={isHost ?? false}
            isMuted={isMuted}
            myHandRaised={myHandRaised}
            myRole={myRole === "co-host" ? "host" : myRole}
            activeMeetingHostId={activeMeeting.hostId}
            remoteParticipants={remoteParticipants}
            participantRoles={participantRoles}
            raisedHands={raisedHands}
            admittedParticipants={admittedParticipants.map((p) => ({
              userId: p.userId,
              name: p.name,
              avatar: p.avatar,
              role: p.role,
            }))}
            stageRequests={stageRequests}
            screenSharePermissions={screenSharePermissions}
            onKick={handleKick}
            onMuteParticipant={handleMuteParticipant}
            onMuteAll={handleMuteAll}
            onToggleScreenSharePerm={handleToggleScreenSharePerm}
            onInviteToStage={handleInviteToStage}
            onRemoveFromStage={handleRemoveFromStage}
            onAcceptStageRequest={handleAcceptStageRequest}
            onDeclineStageRequest={handleDeclineStageRequest}
            chatMessages={chatMessages}
            chatInput={chatInput}
            onChatInputChange={setChatInput}
            onSendChat={handleSendChat}
            polls={polls}
            myVotes={myVotes}
            showCreatePoll={showCreatePoll}
            pollQuestion={pollQuestion}
            pollOptions={pollOptions}
            onSetShowCreatePoll={setShowCreatePoll}
            onPollQuestionChange={setPollQuestion}
            onPollOptionChange={(i, v) => {
              const next = [...pollOptions]
              next[i] = v
              setPollOptions(next)
            }}
            onAddPollOption={() => setPollOptions([...pollOptions, ""])}
            onRemovePollOption={(i) => setPollOptions(pollOptions.filter((_, j) => j !== i))}
            onCreatePoll={handleCreatePoll}
            onVotePoll={handleVotePoll}
          />
        )}

        {/* Bottom controls */}
        <MeetingControls
          isMuted={isMuted}
          isVideoOff={isVideoOff}
          isScreenSharing={isScreenSharing}
          isLoudspeaker={isLoudspeaker}
          isMobile={isMobile}
          isHost={isHost ?? false}
          isEndingMeeting={isEndingMeeting}
          myHandRaised={myHandRaised}
          myRole={myRole === "co-host" ? "host" : myRole}
          hasRequestedStage={hasRequestedStage}
          showReactionPicker={showReactionPicker}
          activeTab={activeTab}
          unreadChat={unreadChat}
          pendingRequestCount={pendingRequests.length}
          stageRequestCount={stageRequests.length}
          screenShareDisabled={!!screenSharer && !isScreenSharing}
          onToggleMute={toggleMute}
          onMuteAll={handleMuteAll}
          onToggleVideo={toggleVideo}
          onToggleScreenShare={toggleScreenShare}
          onToggleLoudspeaker={toggleLoudspeaker}
          onToggleHand={handleToggleHand}
          onReaction={handleReaction}
          onToggleReactionPicker={() => setShowReactionPicker(!showReactionPicker)}
          onTabChange={(tab) => {
            if (tab === "chat") setUnreadChat(0)
            setActiveTab(tab)
          }}
          onRequestStage={handleRequestStage}
          onEndMeeting={handleEndMeeting}
          onLeaveMeeting={handleHostLeave}
        />
      </div>
    )
  }

  /* ── RENDER: LOBBY ── */
  return (
    <div className="relative flex flex-col h-dvh min-h-0">
      {setupMessage && <SetupOverlay message={setupMessage} />}
      {joinError && (
        <div
          role="alert"
          className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md items-start gap-3 rounded-lg border border-ws-hairline bg-ws-surface px-4 py-3 shadow-lg"
        >
          <p className="flex-1 text-sm text-ws-primary">{joinError}</p>
          <button
            type="button"
            onClick={() => setJoinError(null)}
            className="text-xs font-medium text-ws-muted transition-colors hover:text-ws-primary"
          >
            Dismiss
          </button>
        </div>
      )}
      {waitingForApproval && (
        <WaitingRoom
          meetingTitle={waitingForApproval}
          onCancel={() => setWaitingForApproval(null)}
        />
      )}
      {tabConflict && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ws-page/95">
          <div className="bg-card border border-border rounded-lg p-6 max-w-sm text-center space-y-4">
            <div className="size-12 mx-auto rounded-full bg-ws-warning/10 flex items-center justify-center">
              <svg className="size-6 text-ws-warning" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div>
              <h3 className="font-semibold text-lg">Already in Meeting</h3>
              <p className="text-sm text-muted-foreground mt-1">
                You&apos;re already in this meeting in another tab. Close that tab first to join here.
              </p>
            </div>
            <Button variant="outline" onClick={() => setTabConflict(null)} className="w-full">
              Dismiss
            </Button>
          </div>
        </div>
      )}
      <Topbar title={pageTitle} breadcrumbOverrides={{ meetings: pageTitle }} />

      {activeMeeting && isJoined && meetingCtx.isMinimized && (
        <ReturnToMeetingBanner
          meetingTitle={activeMeeting.title}
          meetingStartTime={meetingStartTime}
          onReturn={() => meetingCtx.setMinimized(false)}
        />
      )}

      <div className="flex-1 overflow-y-auto">
        <div className="px-4 md:px-6 pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-6 space-y-6">
          <PageHeader
            title={pageTitle}
            subtitle={
              canStart
                ? "Start a session, or join one you've been invited to."
                : "Join your live classes, mentorship sessions and invitations."
            }
          />

          {/* Quick actions hero */}
          <MeetingQuickActions
            onCreateNew={() => setShowCreate(true)}
            onJoin={handleJoinByLink}
            canStart={canStart}
          />

          {/* Scheduled course classes (spec §12) */}
          <UpcomingClassesList onJoin={handleJoinByLink} />

          {/* Course live session invites */}
          <MeetingInvitesList onJoin={handleJoinByLink} />

          {/* Two-column: Active meetings + History */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            {/* Active meetings - left */}
            <section className="lg:col-span-3 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">Active Meetings</h2>
                {meetings.length > 0 && (
                  <span className="text-[11px] text-muted-foreground/60">
                    {meetings.length} meeting{meetings.length !== 1 ? "s" : ""}
                  </span>
                )}
              </div>
              <ActiveMeetingsList
                meetings={meetings}
                isLoading={isLoadingMeetings}
                userId={user.id}
                onRejoin={handleRejoin}
                canStart={canStart}
                inRoomId={activeMeeting?.id}
              />
            </section>

            {/* History - right */}
            <section className="lg:col-span-2 space-y-3">
              <div className="rounded-lg border border-ws-hairline bg-card overflow-hidden">
                <div className="px-3 pt-3 pb-1">
                  <h2 className="text-sm font-semibold text-foreground">Recent History</h2>
                </div>
                <div className="max-h-[calc(100dvh-20rem)] overflow-y-auto">
                  <MeetingHistory
                    history={meetingHistory}
                    isLoading={isLoadingHistory}
                    onDelete={handleDeleteHistory}
                  />
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      <CreateMeetingModal open={showCreate} onOpenChange={setShowCreate} onCreate={handleCreate} />
    </div>
  )
}
