"use client"
import { CalendarClockIcon, ChevronLeftIcon, ChevronRightIcon, CircleCheckIcon, CopyIcon, LoaderCircleIcon, SearchIcon, UserIcon, UsersIcon, VideoIcon, XIcon } from "@/components/icons"

import { useState, useCallback, useRef, useEffect } from "react"
import Image from "next/image"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Carousel, CarouselContent, CarouselItem, type CarouselApi } from "@/components/ui/carousel"

import {
  inviteByEmail,
  searchUsersByEmail,
  type InviteResult,
} from "@/lib/actions/meetings"

import { RenderIcon } from "@/components/shared/render-icon"
import { isoToLocalInput, localInputToIso } from "@/lib/datetime-local"

/* ═══════════════════════════════════════════════════════════
   INSTRUCTOR INVITE DIALOG
   Unique invite modal for instructors:
   1. Meeting link field (read-only + copy)
   2. Search by email + send invite
   ═══════════════════════════════════════════════════════════ */

type InvitedUser = {
  email: string
  name: string
  status: "inviting" | "invited" | "already_in_call" | "error"
  error?: string
}

type SearchResult = {
  id: string
  email: string
  name: string
  avatar: string | null
  status: "available" | "already_in_call" | "invited"
}

export function InstructorInviteDialog({
  open,
  onOpenChange,
  meetingId,
  meetingLink,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  meetingId: string
  meetingLink: string
}) {
  const [copiedLink, setCopiedLink] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [invitedUsers, setInvitedUsers] = useState<Map<string, InvitedUser>>(new Map())
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Each search gets a number; a reply that is no longer the newest (or the dialog closed) is dropped.
  const searchSeq = useRef(0)

  function copyLink() {
    // Only say "Copied" when the browser really copied it (it refuses without permission).
    navigator.clipboard
      .writeText(meetingLink)
      .then(() => {
        setCopiedLink(true)
        setTimeout(() => setCopiedLink(false), 2000)
      })
      .catch(() => {})
  }

  const handleSearch = useCallback(
    async (query: string) => {
      const seq = ++searchSeq.current
      if (query.length < 3) {
        setSearchResults([])
        setIsSearching(false)
        return
      }
      setIsSearching(true)
      const result = await searchUsersByEmail(query, meetingId)
      if (seq !== searchSeq.current) return
      if (result.success && result.users) {
        // Merge local invite state with server state
        setSearchResults(
          result.users.map((u) => {
            const local = invitedUsers.get(u.email)
            if (local?.status === "invited") return { ...u, status: "invited" as const }
            if (local?.status === "already_in_call") return { ...u, status: "already_in_call" as const }
            return u
          })
        )
      }
      setIsSearching(false)
    },
    [meetingId, invitedUsers]
  )

  function handleSearchInput(value: string) {
    setSearchQuery(value)
    // Text typed since the last search makes any reply still in flight stale.
    searchSeq.current++
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => handleSearch(value), 400)
  }

  async function handleInvite(email: string, name: string) {
    // Show inviting state
    setInvitedUsers((prev) => {
      const next = new Map(prev)
      next.set(email, { email, name, status: "inviting" })
      return next
    })

    // Update search results to show inviting
    setSearchResults((prev) =>
      prev.map((u) => (u.email === email ? { ...u, status: "invited" as const } : u))
    )

    const result: InviteResult = await inviteByEmail(meetingId, email)

    setInvitedUsers((prev) => {
      const next = new Map(prev)
      if (result.status === "already_in_call") {
        next.set(email, { email, name: result.userName || name, status: "already_in_call" })
      } else if (result.success) {
        next.set(email, { email, name: result.userName || name, status: "invited" })
      } else {
        next.set(email, { email, name, status: "error", error: result.status === "not_found" ? "No Academy account with this email" : result.error })
      }
      return next
    })

    // Update search results with final status. A failed invite goes back to "Invite" (the Sent list says why).
    setSearchResults((prev) =>
      prev.map((u) => {
        if (u.email !== email) return u
        if (result.status === "already_in_call") return { ...u, status: "already_in_call" as const }
        if (!result.success) return { ...u, status: "available" as const }
        return { ...u, status: "invited" as const }
      })
    )
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      // A search still waiting on its debounce must not reopen the dialog with stale results.
      if (debounceRef.current) clearTimeout(debounceRef.current)
      searchSeq.current++
      setSearchQuery("")
      setSearchResults([])
      setIsSearching(false)
    }
    onOpenChange(nextOpen)
  }

  return (
    open ? (
      <div className="fixed inset-0 z-50 flex items-center justify-center">
        <div className="absolute inset-0 bg-black/40" onClick={() => handleOpenChange(false)} />
        <div className="relative w-full max-w-sm mx-4 bg-card border border-ws-hairline rounded-lg shadow-[var(--ws-shadow-sheet)] overflow-hidden animate-in fade-in-0 zoom-in-95 duration-[var(--ws-motion-base)] max-h-[85dvh] flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-5 pb-1 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-muted/60 flex items-center justify-center">
                <UsersIcon  size={17} className="text-foreground" />
              </div>
              <h2 className="text-sm font-semibold text-foreground">Invite People</h2>
            </div>
            <button
              onClick={() => handleOpenChange(false)}
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted/80 transition-colors"
            >
              <XIcon  size={16} className="text-muted-foreground" />
            </button>
          </div>

          {/* Body */}
          <div className="px-5 pb-5 pt-3 space-y-4 overflow-y-auto">
            {/* Meeting Link */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Meeting Link</label>
              <div className="relative">
                <Input
                  value={meetingLink}
                  readOnly
                  className="h-9 md:h-9 pr-9 text-xs bg-muted/20 border-ws-hairline text-foreground/60 select-all cursor-text"
                />
                <button
                  onClick={copyLink}
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7 rounded-md flex items-center justify-center hover:bg-muted transition-colors"
                >
                  <RenderIcon icon={copiedLink ? CircleCheckIcon : CopyIcon}
                    
                    size={13}
                    className={copiedLink ? "text-ws-success" : "text-muted-foreground/60"} />
                </button>
              </div>
            </div>

            {/* Search */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-medium text-muted-foreground">Invite by Email</label>
              <div className="relative">
                <SearchIcon
                  
                  size={13}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground/40" />
                <Input
                  placeholder="Search by email..."
                  value={searchQuery}
                  onChange={(e) => handleSearchInput(e.target.value)}
                  className="h-9 md:h-9 pl-8 text-xs bg-muted/20 border-ws-hairline"
                  autoComplete="off"
                />
                {isSearching && (
                  <LoaderCircleIcon
                    
                    size={13}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground animate-spin" />
                )}
              </div>

              {/* Results */}
              {searchResults.length > 0 && (
                <div className="rounded-lg bg-muted/20 overflow-hidden">
                  {searchResults.map((user, i) => {
                    const localState = invitedUsers.get(user.email)
                    const isInviting = localState?.status === "inviting"
                    const isInvited = user.status === "invited" || localState?.status === "invited"
                    const isInCall = user.status === "already_in_call" || localState?.status === "already_in_call"

                    return (
                      <div
                        key={user.id}
                        className={`flex items-center gap-2.5 px-3 py-2 ${i > 0 ? "border-t border-ws-hairline" : ""}`}
                      >
                        <Avatar className="w-7 h-7 shrink-0">
                          {user.avatar && <AvatarImage src={user.avatar} alt={user.name} />}
                          <AvatarFallback className="text-[9px] font-medium bg-muted text-muted-foreground">
                            {user.name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-medium truncate">{user.name}</p>
                          <p className="text-[10px] text-muted-foreground/50 truncate">{user.email}</p>
                        </div>

                        {isInCall ? (
                          <span className="text-[10px] font-medium text-ws-success shrink-0">In call</span>
                        ) : isInviting ? (
                          <LoaderCircleIcon  size={12} className="text-muted-foreground animate-spin shrink-0" />
                        ) : isInvited ? (
                          <CircleCheckIcon  size={12} className="text-ws-success shrink-0" />
                        ) : (
                          <button
                            onClick={() => handleInvite(user.email, user.name)}
                            className="h-6 px-2.5 rounded-md text-[10px] font-medium bg-foreground text-background hover:opacity-90 transition-opacity shrink-0"
                          >
                            Invite
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {searchQuery.length >= 3 && !isSearching && searchResults.length === 0 && (
                <p className="text-center py-3 text-[11px] text-muted-foreground/50">No users found</p>
              )}
            </div>

            {/* Sent Invites */}
            {invitedUsers.size > 0 && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Sent ({invitedUsers.size})
                </label>
                <div className="space-y-0.5 max-h-28 overflow-y-auto">
                  {Array.from(invitedUsers.values()).map((inv) => (
                    <div key={inv.email} className="flex items-center gap-2 px-2 py-1.5 rounded-lg">
                      <div className="w-4 h-4 rounded-full bg-muted/40 flex items-center justify-center shrink-0">
                        <UserIcon  size={8} className="text-muted-foreground/50" />
                      </div>
                      <span className="text-[11px] font-medium truncate flex-1">{inv.name}</span>
                      {inv.status === "inviting" && <LoaderCircleIcon  size={10} className="text-muted-foreground animate-spin shrink-0" />}
                      {inv.status === "invited" && <CircleCheckIcon  size={10} className="text-ws-success shrink-0" />}
                      {inv.status === "already_in_call" && <span className="text-[9px] text-ws-success shrink-0">In call</span>}
                      {inv.status === "error" && <span className="text-[9px] text-ws-danger shrink-0 max-w-[60%] text-right">{inv.error || "Failed"}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    ) : null
  )
}

/* ═══════════════════════════════════════════════════════════
   INSTRUCTOR COURSE MEETING CARDS
   Shows published courses with Start Meeting CTA
   ═══════════════════════════════════════════════════════════ */

export type CourseSummary = {
  id: string
  title: string
  thumbnailUrl: string | null
  enrolledCount: number
}

export function CourseMeetingCards({
  courses,
  isLoading,
  onStartMeeting,
}: {
  courses: CourseSummary[]
  isLoading: boolean
  onStartMeeting: (course: CourseSummary) => void
}) {
  const [api, setApi] = useState<CarouselApi>()
  const [canScrollPrev, setCanScrollPrev] = useState(false)
  const [canScrollNext, setCanScrollNext] = useState(false)

  useEffect(() => {
    if (!api) return
    const onSelect = () => {
      setCanScrollPrev(api.canScrollPrev())
      setCanScrollNext(api.canScrollNext())
    }
    onSelect()
    api.on("reInit", onSelect)
    api.on("select", onSelect)
    return () => {
      api.off("select", onSelect)
      api.off("reInit", onSelect)
    }
  }, [api])

  if (isLoading) {
    return (
      <div className="flex gap-3 overflow-hidden">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-56 w-64 shrink-0 rounded-lg bg-muted/40 animate-pulse" />
        ))}
      </div>
    )
  }

  // 2026-12-10: was `return null`, so faculty with no program saw no way to schedule and no reason why.
  // 2026-12-11: the heading shows here too. Tutors reported "no section that said schedule a live class".
  if (courses.length === 0) {
    return (
      <div className="space-y-1 rounded-lg border border-ws-hairline bg-card p-4">
        <h2 className="text-sm font-semibold text-foreground">Schedule a live class</h2>
        <p className="text-xs text-muted-foreground">
          You have no program to hold a class in yet. A live class belongs to a published program you teach: ask an
          admin to add you as its faculty, and it will show here. A quick call is not recorded.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">Schedule a live class</h2>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground/60 mr-1">
            Recorded and saved for your students
          </span>
          <button
            onClick={() => api?.scrollPrev()}
            disabled={!canScrollPrev}
            className="h-7 w-7 rounded-lg flex items-center justify-center border border-ws-hairline hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            <ChevronLeftIcon  size={14} className="text-foreground/70" />
          </button>
          <button
            onClick={() => api?.scrollNext()}
            disabled={!canScrollNext}
            className="h-7 w-7 rounded-lg flex items-center justify-center border border-ws-hairline hover:bg-muted/60 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            <ChevronRightIcon  size={14} className="text-foreground/70" />
          </button>
        </div>
      </div>

      <Carousel
        setApi={setApi}
        opts={{ align: "start", skipSnaps: true, dragFree: true }}
        className="w-full"
      >
        <CarouselContent className="-ml-3">
          {courses.map((course) => (
            <CarouselItem key={course.id} className="pl-3 basis-[260px] sm:basis-[280px] md:basis-[300px]">
              <div className="group relative rounded-lg border border-ws-hairline bg-card overflow-hidden hover:border-ws-hairline transition-all">
                <div className="relative h-56 bg-muted/30">
                  {course.thumbnailUrl ? (
                    <Image
                      src={course.thumbnailUrl}
                      alt={course.title}
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <VideoIcon  size={28} className="text-muted-foreground/30" />
                    </div>
                  )}

                  <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/60 via-black/30 to-transparent">
                    <div className="flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-[13px] font-semibold text-white truncate drop-shadow-sm">{course.title}</h3>
                        <div className="flex items-center gap-1 mt-0.5">
                          <UsersIcon  size={10} className="text-white/70" />
                          <span className="text-[10px] text-white/70 font-medium">{course.enrolledCount} enrolled</span>
                        </div>
                      </div>

                      <button
                        onClick={() => onStartMeeting(course)}
                        className="flex items-center gap-1.5 h-8 px-3.5 rounded-lg text-[11px] font-semibold text-white bg-black/55 border border-white/20 hover:bg-black/70 transition-colors shrink-0"
                      >
                        <VideoIcon  size={13} />
                        Start or schedule
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </CarouselItem>
          ))}
        </CarouselContent>
      </Carousel>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════
   CREATE COURSE MEETING MODAL
   Prefilled title from course, editable
   ═══════════════════════════════════════════════════════════ */

export function CreateCourseMeetingModal({
  open,
  onOpenChange,
  course,
  onCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  course: CourseSummary | null
  /** `scheduledAtISO` set → schedule the class for later instead of starting it now. */
  onCreate: (courseId: string, title: string, scheduledAtISO?: string) => void
}) {
  const [title, setTitle] = useState(course ? `${course.title} — Session` : "")
  const [isCreating, setIsCreating] = useState(false)
  const [scheduleLater, setScheduleLater] = useState(false)
  const [scheduledLocal, setScheduledLocal] = useState("")
  const [minLocal, setMinLocal] = useState("")
  const [scheduleError, setScheduleError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /** In-flight submit guard — a ref, so a same-tick second click sees it before any re-render. */
  const submittingRef = useRef(false)

  useEffect(() => {
    // Closing or reopening the modal starts a fresh submit.
    submittingRef.current = false
    if (open && course) {
      setTimeout(() => {
        setIsCreating(false)
        setTitle(`${course.title} — Session`)
        // Earliest pickable start, in the viewer's timezone.
        setMinLocal(isoToLocalInput(new Date(Date.now() + 5 * 60_000).toISOString()))
        inputRef.current?.focus()
      }, 100)
    }
  }, [open, course])

  function handleCreate() {
    // One submit per open: a double click (or Enter then click) would otherwise
    // create two classes — two rooms, double emails, double reminders.
    if (submittingRef.current || !title.trim() || !course) return
    if (scheduleLater) {
      const iso = localInputToIso(scheduledLocal)
      if (!iso) {
        setScheduleError("Pick a date and time")
        return
      }
      if (new Date(iso).getTime() <= Date.now() + 60_000) {
        setScheduleError("Class time must be in the future")
        return
      }
      setScheduleError(null)
      submittingRef.current = true
      setIsCreating(true)
      onCreate(course.id, title.trim(), iso)
      return
    }
    submittingRef.current = true
    setIsCreating(true)
    onCreate(course.id, title.trim())
  }

  if (!course || !open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={() => onOpenChange(false)} />
      <div className="relative w-full max-w-md mx-4 bg-card border border-ws-hairline rounded-lg shadow-[var(--ws-shadow-sheet)] overflow-hidden animate-in fade-in-0 zoom-in-95 duration-[var(--ws-motion-base)]">
        {/* Thumbnail header */}
        {course.thumbnailUrl ? (
          <div className="relative h-36 bg-muted/30">
            <Image src={course.thumbnailUrl} alt={course.title} fill className="object-cover" />
            <div className="absolute inset-0 bg-black/30" />
            {/* Close button on thumbnail */}
            <button
              onClick={() => onOpenChange(false)}
              className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/30 flex items-center justify-center hover:bg-black/50 transition-colors"
            >
              <XIcon  size={14} className="text-white" />
            </button>
            {/* Floating course title over thumbnail */}
            <div className="absolute bottom-3 left-4 right-4">
              <p className="text-white/70 text-[10px] font-medium uppercase tracking-wider">New Session</p>
              <h3 className="text-white text-sm font-semibold truncate mt-0.5">{course.title}</h3>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between px-5 pt-5 pb-1">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-muted/50 flex items-center justify-center">
                <VideoIcon  size={18} className="text-muted-foreground" />
              </div>
              <div>
                <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider">New Session</p>
                <h2 className="text-sm font-semibold text-foreground">{course.title}</h2>
              </div>
            </div>
            <button
              onClick={() => onOpenChange(false)}
              className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted/80 transition-colors"
            >
              <XIcon  size={16} className="text-muted-foreground" />
            </button>
          </div>
        )}

        {/* Body */}
        <div className="px-5 py-5 space-y-4">
          {/* Enrolled count badge */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-muted/30">
            <UsersIcon  size={14} className="text-muted-foreground" />
            <span className="text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{course.enrolledCount}</span>{" "}
              student{course.enrolledCount !== 1 ? "s" : ""} will be notified via email
            </span>
          </div>

          {/* Session title input */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-muted-foreground">Session Title</label>
            <Input
              ref={inputRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleCreate()}
              placeholder="e.g. Week 3 — Market Analysis"
              className="h-11 text-sm bg-muted/20 border-ws-hairline rounded-lg focus-visible:ring-1 focus-visible:ring-foreground/20"
            />
          </div>

          {/* Schedule for later (spec §12 Upcoming classes) */}
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ws-primary">
              <input
                type="checkbox"
                checked={scheduleLater}
                onChange={(e) => {
                  setScheduleLater(e.target.checked)
                  setScheduleError(null)
                }}
                className="h-4 w-4 accent-ws-brand"
              />
              <CalendarClockIcon size={14} className="text-ws-muted" aria-hidden />
              Schedule for later
            </label>
            {scheduleLater && (
              <div className="space-y-1.5">
                <Input
                  type="datetime-local"
                  aria-label="Class date and time"
                  value={scheduledLocal}
                  min={minLocal}
                  onChange={(e) => {
                    setScheduledLocal(e.target.value)
                    setScheduleError(null)
                  }}
                  className="h-11 text-sm bg-muted/20 border-ws-hairline rounded-lg"
                />
                <p className="text-[11px] text-ws-muted">
                  Students whose plan includes live classes see it on their dashboard and get a reminder before it starts.
                </p>
                {scheduleError && <p className="text-xs text-ws-danger">{scheduleError}</p>}
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex gap-2 pt-1">
            <button
              onClick={() => onOpenChange(false)}
              className="flex-1 h-11 rounded-lg text-sm font-medium text-muted-foreground border border-ws-hairline hover:bg-muted/40 transition-colors"
            >
              Cancel
            </button>
            <Button
              onClick={handleCreate}
              disabled={!title.trim() || isCreating || (scheduleLater && !scheduledLocal)}
              className="flex-1 gap-2 h-11 bg-foreground hover:bg-foreground/90 text-background text-sm font-medium rounded-lg"
            >
              {isCreating ? (
                <>
                  <LoaderCircleIcon  size={15} className="animate-spin" />
                  {scheduleLater ? "Scheduling..." : "Starting..."}
                </>
              ) : scheduleLater ? (
                <>
                  <CalendarClockIcon size={15} />
                  Schedule class
                </>
              ) : (
                <>
                  <VideoIcon  size={15} />
                  Start Session
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
