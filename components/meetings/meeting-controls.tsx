"use client"
import { useState } from "react"
import { ChartColumnIcon, HandIcon, SmilePlusIcon, MessageCircleIcon, MicIcon, MicOffIcon, PhoneOffIcon, ScreenShareIcon, UsersIcon, VideoIcon, VideoOffIcon, Volume2Icon, VolumeXIcon, XIcon } from "@/components/icons"

import { cn } from "@/lib/utils"
import { REACTIONS } from "@/components/meetings/participant-tiles"
import type { ActiveTab } from "@/components/meetings/meeting-side-panel"

import { RenderIcon } from "@/components/shared/render-icon"

type MeetingControlsProps = {
  isMuted: boolean
  isVideoOff: boolean
  isScreenSharing: boolean
  isLoudspeaker: boolean
  isMobile: boolean
  isHost: boolean
  isEndingMeeting: boolean
  myHandRaised: boolean
  myRole: "host" | "participant" | "guest"
  hasRequestedStage: boolean
  showReactionPicker: boolean
  activeTab: ActiveTab | null
  unreadChat: number
  pendingRequestCount: number
  stageRequestCount: number
  screenShareDisabled: boolean
  onToggleMute: () => void
  /** Host only: turn off every student's microphone. */
  onMuteAll?: () => void
  onToggleVideo: () => void
  onToggleScreenShare: () => void
  onToggleLoudspeaker: () => void
  onToggleHand: () => void
  onReaction: (reactionId: string) => void
  onToggleReactionPicker: () => void
  onTabChange: (tab: ActiveTab | null) => void
  onRequestStage: () => void
  onEndMeeting: () => void
  /** Host only: step out and keep the class live. With it, the host's red button opens a Leave / End choice. */
  onLeaveMeeting?: () => void
}

export function MeetingControls({
  isMuted,
  isVideoOff,
  isScreenSharing,
  isLoudspeaker,
  isMobile,
  isHost,
  isEndingMeeting,
  myHandRaised,
  myRole,
  hasRequestedStage,
  showReactionPicker,
  activeTab,
  unreadChat,
  pendingRequestCount,
  stageRequestCount,
  screenShareDisabled,
  onToggleMute,
  onMuteAll,
  onToggleVideo,
  onToggleScreenShare,
  onToggleLoudspeaker,
  onToggleHand,
  onReaction,
  onToggleReactionPicker,
  onTabChange,
  onRequestStage,
  onEndMeeting,
  onLeaveMeeting,
}: MeetingControlsProps) {
  // 2026-12-13: the host's one-tap "End" closed the class for everyone by accident.
  // The host now picks: leave (class stays live) or end for everyone, with a confirm.
  const hostChoice = isHost && !!onLeaveMeeting
  const [endMenu, setEndMenu] = useState<"closed" | "choose" | "confirm">("closed")
  const isGuest = myRole === "guest"
  const totalBadge = pendingRequestCount + stageRequestCount
  const [mutedAll, setMutedAll] = useState(false)
  // Phones: iPhones and iPads can share from iOS 27; Android browsers cannot. A host still gets the
  // button there, and the page tells them what to use instead.
  const canShare = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function"
  return (
    <div className="absolute bottom-0 left-0 right-0 z-30 flex flex-col items-center pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-4 px-2 md:px-3 pointer-events-none gap-2">
      {/* Mobile reaction picker */}
      {isMobile && showReactionPicker && (
        <div className="pointer-events-auto rounded-lg animate-in fade-in zoom-in-95 duration-[var(--ws-motion-fast)] bg-black/55 border border-white/10 p-2">
          <div className="flex items-center gap-1.5">
            {REACTIONS.map((r) => (
              <button key={r.id} onClick={() => onReaction(r.id)}
                className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/10 active:bg-white/20 transition-colors"
                title={r.label}>
                <span className="text-xl leading-none">{r.emoji}</span>
              </button>
            ))}
            <button onClick={onToggleReactionPicker}
              className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-white/10 transition-colors ml-0.5"
              title="Close">
              <XIcon  size={14} className="text-foreground/70" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile secondary controls row */}
      <div className="pointer-events-auto md:hidden flex items-center gap-0.5 px-2 py-1.5 rounded-lg bg-black/55 border border-white/10">
        {!isGuest && (
          <>
            <button onClick={onToggleHand} className="flex flex-col items-center px-2.5">
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center transition-all", myHandRaised ? "bg-ws-warning/20" : "bg-transparent")}>
                <HandIcon size={16} className={myHandRaised ? "text-ws-warning" : "text-foreground"} />
              </div>
            </button>
            <button onClick={onToggleReactionPicker} className="flex flex-col items-center px-2.5">
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center transition-all", showReactionPicker ? "bg-foreground/90" : "bg-transparent")}>
                <SmilePlusIcon size={16} className="text-foreground" />
              </div>
            </button>
          </>
        )}
        <button onClick={() => onTabChange(activeTab === "people" ? null : "people")} className="flex flex-col items-center px-2.5 relative">
          <div className={cn("w-9 h-9 rounded-full flex items-center justify-center transition-all", activeTab === "people" ? "bg-foreground/90" : "bg-transparent")}>
            <UsersIcon  size={16} className={activeTab === "people" ? "text-background" : "text-foreground"} />
          </div>
          {totalBadge > 0 && (
            <span className="absolute -top-0.5 right-0 w-4 h-4 rounded-full bg-ws-warning text-[9px] flex items-center justify-center text-white font-bold">{totalBadge}</span>
          )}
        </button>
        <button onClick={() => { onTabChange(activeTab === "chat" ? null : "chat") }} className="flex flex-col items-center px-2.5 relative">
          <div className={cn("w-9 h-9 rounded-full flex items-center justify-center transition-all", activeTab === "chat" ? "bg-foreground/90" : "bg-transparent")}>
            <MessageCircleIcon  size={16} className={activeTab === "chat" ? "text-background" : "text-foreground"} />
          </div>
          {unreadChat > 0 && activeTab !== "chat" && (
            <span className="absolute -top-0.5 right-0 w-4 h-4 rounded-full bg-foreground text-[9px] flex items-center justify-center text-background font-bold">{unreadChat > 9 ? "9+" : unreadChat}</span>
          )}
        </button>
        <button onClick={() => onTabChange(activeTab === "polls" ? null : "polls")} className="flex flex-col items-center px-2.5">
          <div className={cn("w-9 h-9 rounded-full flex items-center justify-center transition-all", activeTab === "polls" ? "bg-foreground/90" : "bg-transparent")}>
            <ChartColumnIcon  size={16} className={activeTab === "polls" ? "text-background" : "text-foreground"} />
          </div>
        </button>
      </div>

      {/* Primary controls row. 2026-12-11: its labels show on phones too; learners saw bare icons and did not know how to speak. */}
      <div className="pointer-events-auto flex items-center gap-0.5 md:gap-1 px-1.5 md:px-2.5 py-1.5 md:py-2 rounded-lg bg-black/55 border border-white/10">
        {/* Guest: ask the host for the stage (camera and screen share) */}
        {isGuest && (
          <button onClick={onRequestStage} disabled={hasRequestedStage} title="Ask the host to let you turn your camera on"
            className="flex flex-col items-center gap-0.5 px-1 md:px-2 shrink-0 disabled:opacity-60">
            <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all",
              hasRequestedStage ? "bg-ws-warning/20 ring-1 ring-ws-warning/40" : "bg-ws-success/15 hover:bg-ws-success/25")}>
              <VideoIcon  size={16} className={cn("md:w-4.5! md:h-4.5!",
                hasRequestedStage ? "text-ws-warning" : "text-ws-success")} />
            </div>
            <span className="text-[9px] text-muted-foreground font-medium">
              {hasRequestedStage ? "Requested" : "Join stage"}
            </span>
          </button>
        )}

        {/* Mute - 2026-12-11: guests get it too, so the audience can talk without waiting for the host */}
        <button onClick={onToggleMute} className="flex flex-col items-center gap-0.5 px-1 md:px-2 shrink-0">
          <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", isMuted ? "bg-foreground/90" : "bg-transparent")}>
            <RenderIcon icon={isMuted ? MicOffIcon : MicIcon}  size={16} className={cn("md:w-4.5! md:h-4.5!", isMuted ? "text-background" : "text-foreground")} />
          </div>
          <span className="text-[9px] text-muted-foreground font-medium">{isMuted ? "Unmute" : "Mute"}</span>
        </button>

        {/* 2026-12-21: "Mute everyone" sat inside People, and only while someone was unmuted, so hosts
            never found it and one open microphone drowned the class. */}
        {isHost && onMuteAll && (
          <button
            onClick={() => {
              onMuteAll()
              setMutedAll(true)
              setTimeout(() => setMutedAll(false), 2000)
            }}
            title="Turn off everyone else's microphone"
            className="flex flex-col items-center gap-0.5 px-1 md:px-2 shrink-0">
            <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", mutedAll ? "bg-foreground/90" : "bg-transparent")}>
              <VolumeXIcon size={16} className={cn("md:w-4.5! md:h-4.5!", mutedAll ? "text-background" : "text-foreground")} />
            </div>
            <span className="text-[9px] text-muted-foreground font-medium">{mutedAll ? "Muted" : "Mute all"}</span>
          </button>
        )}

        {/* Video - hidden for guests */}
        {!isGuest && (
          <button onClick={onToggleVideo} className="flex flex-col items-center gap-0.5 px-1 md:px-2 shrink-0">
            <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", isVideoOff ? "bg-foreground/90" : "bg-transparent")}>
              <RenderIcon icon={isVideoOff ? VideoOffIcon : VideoIcon}  size={16} className={cn("md:w-4.5! md:h-4.5!", isVideoOff ? "text-background" : "text-foreground")} />
            </div>
            <span className="text-[9px] text-muted-foreground font-medium">{isVideoOff ? "Start" : "Stop"}</span>
          </button>
        )}

        {/* Screen share - hidden for guests. On a phone: where the browser can do it, and always for the host. */}
        {!isGuest && (!isMobile || isHost || canShare) && (
          <button onClick={onToggleScreenShare} disabled={screenShareDisabled}
            className="flex flex-col items-center gap-0.5 px-1 md:px-2 disabled:opacity-30 shrink-0">
            <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", isScreenSharing ? "bg-foreground/90" : "bg-transparent")}>
              <ScreenShareIcon  size={16} className={cn("md:w-4.5! md:h-4.5!", isScreenSharing ? "text-background" : "text-foreground")} />
            </div>
            <span className="text-[9px] text-muted-foreground font-medium">Share</span>
          </button>
        )}

        {/* Mobile loudspeaker */}
        {isMobile && (
          <button onClick={onToggleLoudspeaker} className="flex flex-col items-center gap-0.5 px-1 shrink-0">
            <div className={cn("w-9 h-9 rounded-full flex items-center justify-center transition-all", isLoudspeaker ? "bg-foreground/90" : "bg-transparent")}>
              <Volume2Icon  size={16} className={isLoudspeaker ? "text-background" : "text-foreground"} />
            </div>
          </button>
        )}

        <div className="w-px h-6 md:h-8 bg-white/10 dark:bg-white/6 mx-0.5 shrink-0 hidden md:block" />

        {/* Desktop: secondary controls inline */}
        <button onClick={onToggleHand} className="hidden md:flex flex-col items-center gap-0.5 px-2 shrink-0">
          <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", myHandRaised ? "bg-ws-warning/20" : "bg-transparent")}>
            <HandIcon size={18} className={myHandRaised ? "text-ws-warning" : "text-foreground"} />
          </div>
          <span className="text-[9px] text-muted-foreground font-medium hidden md:block">{myHandRaised ? "Lower" : "Raise"}</span>
        </button>

        <div className="relative shrink-0 hidden md:block">
          <button onClick={onToggleReactionPicker} className="flex flex-col items-center gap-0.5 px-2">
            <div className="w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center bg-transparent">
              <SmilePlusIcon size={18} className="text-foreground" />
            </div>
            <span className="text-[9px] text-muted-foreground font-medium hidden md:block">React</span>
          </button>
          {showReactionPicker && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 rounded-lg animate-in fade-in zoom-in-95 duration-[var(--ws-motion-fast)] bg-ws-surface border border-border dark:border-white/10 shadow-[var(--ws-shadow-nav)] p-2">
              <div className="flex gap-1">
                {REACTIONS.map((r) => (
                  <button key={r.id} onClick={() => onReaction(r.id)}
                    className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-muted transition-colors"
                    title={r.label}>
                    <span className="text-xl leading-none">{r.emoji}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="w-px h-8 bg-white/10 dark:bg-white/6 mx-0.5 shrink-0 hidden md:block" />

        {/* Desktop panel toggles */}
        <button onClick={() => onTabChange(activeTab === "people" ? null : "people")} className="hidden md:flex flex-col items-center gap-0.5 px-2 relative shrink-0">
          <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", activeTab === "people" ? "bg-foreground/90" : "bg-transparent")}>
            <UsersIcon  size={16} className={cn("md:w-4.5! md:h-4.5!", activeTab === "people" ? "text-background" : "text-foreground")} />
          </div>
          {totalBadge > 0 && (
            <span className="absolute -top-0.5 right-0 w-4 h-4 rounded-full bg-ws-warning text-[9px] flex items-center justify-center text-white font-bold">{totalBadge}</span>
          )}
          <span className="text-[9px] text-muted-foreground font-medium hidden md:block">People</span>
        </button>

        <button onClick={() => { onTabChange(activeTab === "chat" ? null : "chat") }} className="hidden md:flex flex-col items-center gap-0.5 px-2 relative shrink-0">
          <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", activeTab === "chat" ? "bg-foreground/90" : "bg-transparent")}>
            <MessageCircleIcon  size={16} className={cn("md:w-4.5! md:h-4.5!", activeTab === "chat" ? "text-background" : "text-foreground")} />
          </div>
          {unreadChat > 0 && activeTab !== "chat" && (
            <span className="absolute -top-0.5 right-0 w-4 h-4 rounded-full bg-foreground text-[9px] flex items-center justify-center text-background font-bold">{unreadChat > 9 ? "9+" : unreadChat}</span>
          )}
          <span className="text-[9px] text-muted-foreground font-medium hidden md:block">Chat</span>
        </button>

        <button onClick={() => onTabChange(activeTab === "polls" ? null : "polls")} className="hidden md:flex flex-col items-center gap-0.5 px-2 shrink-0">
          <div className={cn("w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center transition-all", activeTab === "polls" ? "bg-foreground/90" : "bg-transparent")}>
            <ChartColumnIcon  size={16} className={cn("md:w-4.5! md:h-4.5!", activeTab === "polls" ? "text-background" : "text-foreground")} />
          </div>
          <span className="text-[9px] text-muted-foreground font-medium hidden md:block">Polls</span>
        </button>

        <div className="w-px h-6 md:h-8 bg-white/10 dark:bg-white/6 mx-0.5 shrink-0" />

        {/* End call */}
        <div className="relative shrink-0">
          {hostChoice && endMenu !== "closed" && (
            <div role="dialog" aria-label="Leave or end the class"
              className="absolute bottom-full right-0 mb-3 w-64 rounded-lg bg-ws-surface border border-border dark:border-white/10 shadow-[var(--ws-shadow-nav)] p-2 text-left">
              {endMenu === "choose" ? (
                <>
                  <button onClick={() => { setEndMenu("closed"); onLeaveMeeting?.() }}
                    className="w-full rounded-md px-3 py-2 text-left hover:bg-muted transition-colors">
                    <span className="block text-sm font-medium text-foreground">Leave class</span>
                    <span className="block text-xs text-muted-foreground">The class stays live. You can rejoin.</span>
                  </button>
                  <button onClick={() => setEndMenu("confirm")}
                    className="w-full rounded-md px-3 py-2 text-left hover:bg-muted transition-colors">
                    <span className="block text-sm font-medium text-ws-danger">End class for everyone</span>
                    <span className="block text-xs text-muted-foreground">Closes the class. It can&apos;t be reopened.</span>
                  </button>
                </>
              ) : (
                <div className="px-3 py-2">
                  <p className="text-sm font-medium text-foreground">End the class for everyone?</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Everyone is removed and the class can&apos;t be reopened.</p>
                  <div className="mt-3 flex justify-end gap-2">
                    <button onClick={() => setEndMenu("closed")}
                      className="rounded-md px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors">Cancel</button>
                    <button onClick={() => { setEndMenu("closed"); onEndMeeting() }}
                      className="rounded-md px-3 py-1.5 text-xs font-medium text-white bg-ws-danger hover:bg-ws-danger/90 transition-colors">End class</button>
                  </div>
                </div>
              )}
            </div>
          )}
          <button
            onClick={() => (hostChoice ? setEndMenu((m) => (m === "closed" ? "choose" : "closed")) : onEndMeeting())}
            disabled={isEndingMeeting}
            aria-haspopup={hostChoice ? "dialog" : undefined}
            aria-expanded={hostChoice ? endMenu !== "closed" : undefined}
            className="flex flex-col items-center gap-0.5 px-1 md:px-2 disabled:opacity-70">
            <div className="w-9 h-9 md:w-11 md:h-11 rounded-full flex items-center justify-center bg-ws-danger/85">
              {isEndingMeeting ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <PhoneOffIcon  size={18} className="text-white" />
              )}
            </div>
            <span className="text-[9px] text-muted-foreground font-medium">{isEndingMeeting ? "Ending..." : isHost ? "End" : "Leave"}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
