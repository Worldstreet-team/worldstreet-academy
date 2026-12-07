"use client"
import { UserIcon, VideoIcon } from "@/components/icons"

import { useState, useEffect } from "react"
import Image from "next/image"
import { TILE_ROW, TILE_ROWS } from "@/components/dashboard/tile-bits"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { CardHeader, CardShell, SkeletonRows } from "@/components/ui/system"
import {
  getMyMeetingInvites,
  type MeetingInviteItem,
} from "@/lib/actions/meetings"


/* ═══════════════════════════════════════════════════════════
   MEETING INVITES LIST
   Shows meeting invites from courses the user has purchased
   ═══════════════════════════════════════════════════════════ */

export function MeetingInvitesList({
  onJoin,
}: {
  onJoin: (meetingId: string) => void
}) {
  const [invites, setInvites] = useState<MeetingInviteItem[]>([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    getMyMeetingInvites().then((r) => {
      if (cancelled) return
      if (r.success && r.invites) setInvites(r.invites)
      setIsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (isLoading) {
    return (
      <CardShell className="h-auto">
        <CardHeader title="Course Sessions" />
        <SkeletonRows rows={2} label="Loading sessions" />
      </CardShell>
    )
  }

  if (invites.length === 0) return null

  return (
    <CardShell className="h-auto">
      <CardHeader
        title="Course Sessions"
        right={<span className="text-[13px] tabular-nums text-muted-foreground">{invites.length} active</span>}
      />

      <div className={TILE_ROWS}>
        {invites.map((invite) => (
          <button
            key={invite.meetingId}
            onClick={() => onJoin(invite.meetingId)}
            className={TILE_ROW}
          >
            {/* Thumbnail / icon */}
            <div className="relative w-11 h-11 rounded-[10px] overflow-hidden bg-muted/30 shrink-0 flex items-center justify-center">
              {invite.courseThumbnailUrl ? (
                <Image
                  src={invite.courseThumbnailUrl}
                  alt={invite.courseName || invite.title}
                  fill
                  className="object-cover"
                />
              ) : (
                <VideoIcon  size={16} className="text-muted-foreground/40" />
              )}
              <div className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-success-solid ring-[1.5px] ring-card" />
            </div>

            {/* Info */}
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-medium truncate">{invite.title}</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                {invite.hostAvatar ? (
                  <Avatar className="w-3.5 h-3.5">
                    <AvatarImage src={invite.hostAvatar} alt={invite.hostName} />
                    <AvatarFallback className="text-[5px]">
                      {invite.hostName.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                ) : (
                  <div className="w-3.5 h-3.5 rounded-full bg-muted flex items-center justify-center">
                    <UserIcon  size={7} className="text-muted-foreground" />
                  </div>
                )}
                <span className="text-[12.5px] text-muted-foreground truncate">
                  {invite.hostName}
                </span>
                {invite.courseName && (
                  <>
                    <span className="text-muted-foreground/40">&middot;</span>
                    <span className="text-[12.5px] text-muted-foreground truncate">
                      {invite.courseName}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* A running session's one action, always visible (Owen, 2026-12-01; was a hover-revealed "Join ›"). */}
            <span className="inline-flex h-9 shrink-0 items-center rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground">
              Join
            </span>
          </button>
        ))}
      </div>
    </CardShell>
  )
}
