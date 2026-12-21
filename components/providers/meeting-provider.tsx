"use client"
import { MicIcon, MicOffIcon, PhoneOffIcon, VideoIcon } from "@/components/icons"

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { useRouter, usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

import { RenderIcon } from "@/components/shared/render-icon"
import { pingAttendance } from "@/lib/actions/attendance"
import { ATTENDANCE_PING_MS } from "@/lib/attendance-rules"
import { rtkClient } from "@/lib/rtk-client"

const getRoomStatus = () => rtkClient.status

/* ═══════════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════════ */

type ActiveMeetingInfo = {
  meetingId: string
  title: string
  isHost: boolean
  startTime: Date | null
  participantCount: number
}

type MeetingContextType = {
  activeMeetingInfo: ActiveMeetingInfo | null
  isMinimized: boolean
  registerMeeting: (info: ActiveMeetingInfo) => void
  unregisterMeeting: () => void
  updateMeeting: (partial: Partial<ActiveMeetingInfo>) => void
  setMinimized: (minimized: boolean) => void
  hasActiveMeeting: boolean
  setMeetingCallbacks: (cbs: MeetingCallbacks) => void
  /** Update muted state so PIP bar re-renders */
  setMeetingMuted: (muted: boolean) => void
}

type MeetingCallbacks = {
  onToggleMute: () => void
  onEndMeeting: () => void
}

const MeetingContext = createContext<MeetingContextType | null>(null)

export function useMeeting() {
  const context = useContext(MeetingContext)
  if (!context) {
    throw new Error("useMeeting must be used within MeetingProvider")
  }
  return context
}

/** Safe check outside the provider tree */
export function useActiveMeeting() {
  const context = useContext(MeetingContext)
  return context?.hasActiveMeeting ?? false
}

/* ═══════════════════════════════════════════════════════
   PIP TIMER
   ═══════════════════════════════════════════════════════ */

function PipTimer({ startTime }: { startTime: Date | null }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!startTime) return
    const iv = setInterval(
      () => setElapsed(Math.floor((Date.now() - startTime.getTime()) / 1000)),
      1000,
    )
    return () => clearInterval(iv)
  }, [startTime])
  const h = Math.floor(elapsed / 3600)
  const m = Math.floor((elapsed % 3600) / 60)
  const s = elapsed % 60
  if (h > 0) return <span className="text-xs text-muted-foreground tabular-nums">{h}:{String(m).padStart(2, "0")}:{String(s).padStart(2, "0")}</span>
  return <span className="text-xs text-muted-foreground tabular-nums">{m}:{String(s).padStart(2, "0")}</span>
}

/* ═══════════════════════════════════════════════════════
   PROVIDER
   ═══════════════════════════════════════════════════════ */

export function MeetingProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [activeMeetingInfo, setActiveMeetingInfo] = useState<ActiveMeetingInfo | null>(null)
  const [isMinimized, setIsMinimized] = useState(false)
  const [pipMuted, setPipMuted] = useState(false)
  const callbacksRef = useRef<MeetingCallbacks | null>(null)

  const hasActiveMeeting = activeMeetingInfo !== null
  // Shown here, not in the room screen, so they also reach someone who minimised the class.
  const room = useSyncExternalStore(rtkClient.subscribe, getRoomStatus, getRoomStatus)

  // §12 attendance: bank the learner's time every minute while they are in a class. The provider
  // wraps every authed shell, so the beat survives navigating away while the meeting is minimised;
  // the server ignores meetings that aren't course classes.
  const attendanceMeetingId = activeMeetingInfo?.meetingId
  const attendanceIsHost = activeMeetingInfo?.isHost
  useEffect(() => {
    if (!attendanceMeetingId || attendanceIsHost) return
    const timer = setInterval(() => {
      void pingAttendance(attendanceMeetingId).catch(() => {})
    }, ATTENDANCE_PING_MS)
    return () => clearInterval(timer)
  }, [attendanceMeetingId, attendanceIsHost])

  const registerMeeting = useCallback((info: ActiveMeetingInfo) => {
    setActiveMeetingInfo(info)
    setIsMinimized(false)
  }, [])

  const unregisterMeeting = useCallback(() => {
    setActiveMeetingInfo(null)
    setIsMinimized(false)
    setPipMuted(false)
    callbacksRef.current = null
  }, [])

  const updateMeeting = useCallback((partial: Partial<ActiveMeetingInfo>) => {
    setActiveMeetingInfo((prev) => (prev ? { ...prev, ...partial } : prev))
  }, [])

  const setMeetingCallbacks = useCallback((cbs: MeetingCallbacks) => {
    callbacksRef.current = cbs
  }, [])

  const setMeetingMuted = useCallback((muted: boolean) => {
    setPipMuted(muted)
  }, [])

  const MEETINGS_PATHS = ["/dashboard/meetings", "/instructor/meetings"]
  const isOnMeetingsPage = MEETINGS_PATHS.includes(pathname)

  // Determine which meetings route to navigate to from PiP
  const meetingsRoute = pathname.startsWith("/instructor")
    ? "/instructor/meetings"
    : "/dashboard/meetings"

  // When navigating away from meetings page while in a meeting, auto-minimize
  const prevOnMeetingsPage = useRef(true)
  useEffect(() => {
    // Only auto-minimize when user *navigates away* (transition from on-page to off-page)
    if (hasActiveMeeting && prevOnMeetingsPage.current && !isOnMeetingsPage) {
      // Defer to avoid setState-in-effect lint; runs next microtask
      queueMicrotask(() => setIsMinimized(true))
    }
    prevOnMeetingsPage.current = isOnMeetingsPage
  }, [hasActiveMeeting, isOnMeetingsPage])

  function handlePipClick() {
    if (!isOnMeetingsPage) {
      router.push(meetingsRoute)
    }
    setIsMinimized(false)
  }

  function handlePipEnd(e: React.MouseEvent) {
    e.stopPropagation()
    callbacksRef.current?.onEndMeeting()
  }

  function handlePipMute(e: React.MouseEvent) {
    e.stopPropagation()
    callbacksRef.current?.onToggleMute()
  }

  return (
    <MeetingContext.Provider
      value={{
        activeMeetingInfo,
        isMinimized,
        registerMeeting,
        unregisterMeeting,
        updateMeeting,
        setMinimized: setIsMinimized,
        hasActiveMeeting,
        setMeetingCallbacks,
        setMeetingMuted,
      }}
    >
      {children}

      {/* 2026-12-21: a class opened from a link starts without sound until the page is tapped.
          Any tap turns it on (lib/rtk-client.ts listens); this says so. */}
      {activeMeetingInfo && room.link !== "ok" ? (
        <div
          role="status"
          className="fixed left-1/2 top-3 z-90 flex -translate-x-1/2 items-center gap-2 rounded-full border border-ws-hairline bg-ws-surface px-4 py-2 text-sm font-medium text-ws-primary shadow-lg"
        >
          <span className="h-3.5 w-3.5 rounded-full border-2 border-ws-hairline border-t-ws-primary animate-spin" />
          Reconnecting you to the class
        </div>
      ) : activeMeetingInfo && room.soundBlocked ? (
        <button
          type="button"
          onClick={() => rtkClient.unlockSound()}
          className="fixed left-1/2 top-3 z-90 -translate-x-1/2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg"
        >
          Tap here to turn on the sound
        </button>
      ) : null}

      {/* Floating PIP bar — shown when minimized */}
      {activeMeetingInfo && isMinimized && (
        <div
          className="fixed bottom-24 right-4 z-90 cursor-pointer animate-in slide-in-from-bottom-4 fade-in duration-[var(--ws-motion-base)]"
          onClick={handlePipClick}
        >
          <div className="flex items-center gap-3 px-4 py-3 rounded-lg shadow-2xl border border-ws-hairline bg-background">
            <div className="w-10 h-10 rounded-lg bg-ws-success/15 flex items-center justify-center shrink-0">
              <VideoIcon  size={18} className="text-ws-success" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-medium text-foreground truncate max-w-35">
                {activeMeetingInfo.title}
              </span>
              <div className="flex items-center gap-1.5">
                <span className="relative flex h-1.5 w-1.5">
                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-ws-success" />
                </span>
                <PipTimer startTime={activeMeetingInfo.startTime} />
              </div>
            </div>
            <div className="flex items-center gap-1.5 ml-2">
              <button
                onClick={handlePipMute}
                className={cn(
                  "w-9 h-9 rounded-full flex items-center justify-center transition-colors",
                  pipMuted
                    ? "bg-ws-danger/15 hover:bg-ws-danger/25"
                    : "bg-muted hover:bg-muted/80",
                )}
              >
                <RenderIcon icon={pipMuted ? MicOffIcon : MicIcon}
                  
                  size={16}
                  className={pipMuted ? "text-ws-danger" : "text-foreground"} />
              </button>
              <button
                onClick={handlePipEnd}
                className="w-9 h-9 rounded-full bg-ws-danger/85 hover:bg-ws-danger flex items-center justify-center transition-colors"
              >
                <PhoneOffIcon  size={16} className="text-white" />
              </button>
            </div>
          </div>
        </div>
      )}
    </MeetingContext.Provider>
  )
}
