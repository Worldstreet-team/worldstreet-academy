"use client"
// 2026-11-12: GraduationCapIcon for the not-found state. Was: import { Ban } from "@/components/icons"
import { Ban, GraduationCapIcon } from "@/components/icons"

import * as React from "react"
import { useParams } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/shared/empty-state"

import { useUser } from "@/components/providers/user-provider"
import {
  adminGetApplication,
  adminStartApplicationReview,
  adminAddApplicationNote,
  adminDecideApplication,
  adminScheduleInterview,
  adminProposeSlots,
  adminAssignApplication,
  adminSaveScorecard,
  getApplicationDocumentUrl,
} from "@/lib/actions/applications"
import type { RejectionReason } from "@/lib/db/models"
import { SCHOOL_BY_SLUG } from "@/lib/schools"
import {
  INTERVIEW_LOCATION_MAX,
  INTERVIEW_MODES,
  INTERVIEW_MODE_LABEL,
  INTERVIEW_PREFERENCE_LABEL,
  defaultInterviewMode,
  type InterviewMode,
} from "@/lib/careers"

/** Office or online, and the office address when it's in person — shared by both scheduling dialogs. */
function InterviewPlaceFields({
  mode,
  location,
  onMode,
  onLocation,
}: {
  mode: InterviewMode
  location: string
  onMode: (mode: InterviewMode) => void
  onLocation: (location: string) => void
}) {
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="How the interview is held" className="flex flex-wrap gap-2">
        {INTERVIEW_MODES.map((value) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={mode === value ? "default" : "outline"}
            role="radio"
            aria-checked={mode === value}
            onClick={() => onMode(value)}
          >
            {INTERVIEW_MODE_LABEL[value]}
          </Button>
        ))}
      </div>
      {mode === "office" && (
        <Textarea
          aria-label="Office address and directions"
          value={location}
          onChange={(e) => onLocation(e.target.value)}
          placeholder="Office address, floor and who to ask for at reception"
          maxLength={INTERVIEW_LOCATION_MAX}
          className="min-h-20"
        />
      )}
    </div>
  )
}

const REJECTION_REASONS: { value: RejectionReason; label: string }[] = [
  { value: "not_enough_experience", label: "Not enough experience" },
  { value: "content_fit", label: "Not a fit for our catalog" },
  { value: "quality_concerns", label: "Quality concerns" },
  { value: "incomplete_application", label: "Incomplete application" },
  { value: "other", label: "Other" },
]
import { queryKeys } from "@/lib/hooks/queries/keys"
import { formatDate, formatDateTime, StatusBadge, FilterChips } from "@/components/admin/shared"
import { TeachingDemoCard } from "@/components/admin/teaching-demo-card"
import { datetimeLocalValue } from "@/lib/format"

function LinkRow({ label, href }: { label: string; href?: string }) {
  if (!href) return null
  return (
    <div className="flex items-center justify-between gap-2 text-12">
      <span className="text-muted-foreground">{label}</span>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-brand-text hover:underline truncate max-w-[240px]"
      >
        {href.replace(/^https?:\/\//, "")}
      </a>
    </div>
  )
}

/**
 * An uploaded application PDF held in the private bucket (2026-11-12). Each
 * click mints a fresh 5-minute signed link; the page never holds a URL or key.
 * A phone browser blocks window.open after an await, so it falls back to this
 * tab (the course-resources pattern).
 */
function DocumentRow({
  label,
  action,
  applicationId,
  which,
}: {
  label: string
  action: string
  applicationId: string
  which: "cv" | "extra"
}) {
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  async function open() {
    setBusy(true)
    setError(null)
    let result: Awaited<ReturnType<typeof getApplicationDocumentUrl>>
    try {
      result = await getApplicationDocumentUrl(applicationId, which)
    } catch {
      setBusy(false)
      setError("We couldn't reach the server. Check your connection, or reload the page.")
      return
    }
    setBusy(false)
    if (!result.success) {
      setError(result.error)
      return
    }
    const opened = window.open(result.data.url, "_blank")
    if (opened) opened.opener = null
    else window.location.assign(result.data.url)
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-12">
        <span className="text-muted-foreground">{label}</span>
        <button
          type="button"
          onClick={open}
          disabled={busy}
          className="text-brand-text hover:underline disabled:opacity-60 disabled:no-underline"
        >
          {busy ? "Opening…" : action}
        </button>
      </div>
      {error && <p className="text-right text-[11px] text-error-text">{error}</p>}
    </div>
  )
}

export default function AdminApplicationDetailPage() {
  const params = useParams<{ applicationId: string }>()
  const applicationId = params.applicationId
  const queryClient = useQueryClient()
  const me = useUser()

  const [note, setNote] = React.useState("")
  const [unassignConfirmOpen, setUnassignConfirmOpen] = React.useState(false)
  const [decisionDialog, setDecisionDialog] = React.useState<"approved" | "rejected" | null>(null)
  const [decisionNote, setDecisionNote] = React.useState("")
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [scheduleOpen, setScheduleOpen] = React.useState(false)
  const [scheduleAt, setScheduleAt] = React.useState("")
  const [scheduleError, setScheduleError] = React.useState<string | null>(null)
  const [scheduleMin, setScheduleMin] = React.useState("")
  const [proposeOpen, setProposeOpen] = React.useState(false)
  const [proposeSlots, setProposeSlots] = React.useState<string[]>(["", "", ""])
  const [proposeError, setProposeError] = React.useState<string | null>(null)
  const [placeMode, setPlaceMode] = React.useState<InterviewMode>("online")
  const [placeLocation, setPlaceLocation] = React.useState("")
  const [rejectionReason, setRejectionReason] = React.useState<RejectionReason>("other")
  // Scorecard local state
  const [scDepth, setScDepth] = React.useState(3)
  const [scComms, setScComms] = React.useState(3)
  const [scProd, setScProd] = React.useState(3)
  const [scRec, setScRec] = React.useState<"approve" | "reject" | "unsure">("unsure")
  const [scNotes, setScNotes] = React.useState("")
  const [scSaved, setScSaved] = React.useState(false)
  const scSavedTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  // Clear the "Saved" flash timer if the page unmounts before it fires.
  React.useEffect(() => {
    return () => {
      if (scSavedTimeout.current) clearTimeout(scSavedTimeout.current)
    }
  }, [])

  // 2026-11-12: isPending (no answer yet) rather than isLoading, so the server render and a
  // first client render both show the skeleton, never "not found". Was: const { data: app, isLoading } = useQuery({
  const { data: app, isPending } = useQuery({
    queryKey: queryKeys.adminApplicationDetail(applicationId),
    queryFn: () => adminGetApplication(applicationId),
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.adminApplicationDetail(applicationId) })
    queryClient.invalidateQueries({ queryKey: ["admin", "applications"] })
  }

  const startReview = useMutation({
    mutationFn: () => adminStartApplicationReview(applicationId),
    onSuccess: (res) => {
      if (!res.success) setActionError(res.error ?? "Failed")
      else setActionError(null)
      invalidate()
    },
  })

  const addNote = useMutation({
    mutationFn: () => adminAddApplicationNote(applicationId, note),
    onSuccess: (res) => {
      if (res.success) setNote("")
      invalidate()
    },
  })

  const decide = useMutation({
    mutationFn: (decision: "approved" | "rejected") =>
      adminDecideApplication(
        applicationId,
        decision,
        decisionNote,
        decision === "rejected" ? rejectionReason : undefined
      ),
    onSuccess: (res) => {
      if (!res.success) {
        setActionError(res.error ?? "Failed")
      } else {
        setActionError(null)
        setDecisionDialog(null)
        setDecisionNote("")
      }
      invalidate()
    },
  })

  const schedule = useMutation({
    mutationFn: () =>
      adminScheduleInterview(applicationId, new Date(scheduleAt).toISOString(), {
        mode: placeMode,
        location: placeLocation,
      }),
    onSuccess: (res) => {
      if (!res.success) {
        setScheduleError(res.error ?? "Failed to schedule")
      } else {
        setScheduleError(null)
        setScheduleOpen(false)
        setScheduleAt("")
      }
      invalidate()
    },
  })

  const propose = useMutation({
    mutationFn: () =>
      adminProposeSlots(
        applicationId,
        proposeSlots.filter(Boolean).map((at) => ({ at: new Date(at).toISOString() })),
        { mode: placeMode, location: placeLocation }
      ),
    onSuccess: (res) => {
      if (!res.success) {
        setProposeError(res.error ?? "Failed to propose slots")
      } else {
        setProposeError(null)
        setProposeOpen(false)
        setProposeSlots(["", "", ""])
      }
      invalidate()
    },
  })

  const assign = useMutation({
    mutationFn: (v: boolean) => adminAssignApplication(applicationId, v),
    onSuccess: () => {
      setUnassignConfirmOpen(false)
      invalidate()
    },
  })

  const saveScorecard = useMutation({
    mutationFn: () =>
      adminSaveScorecard(applicationId, {
        expertiseDepth: scDepth,
        communication: scComms,
        productionReadiness: scProd,
        recommendation: scRec,
        notes: scNotes,
      }),
    onSuccess: (res) => {
      if (res.success) {
        setScSaved(true)
        if (scSavedTimeout.current) clearTimeout(scSavedTimeout.current)
        scSavedTimeout.current = setTimeout(() => setScSaved(false), 1500)
      }
      invalidate()
    },
  })

  // Hydrate scorecard form when the application loads
  React.useEffect(() => {
    if (app?.scorecard) {
      setScDepth(app.scorecard.expertiseDepth)
      setScComms(app.scorecard.communication)
      setScProd(app.scorecard.productionReadiness)
      setScRec(app.scorecard.recommendation)
      setScNotes(app.scorecard.notes)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app?.scorecard?.at])

  const isActive =
    app && ["submitted", "under_review", "interview_scheduled"].includes(app.status)

  // Opening a scheduling dialog starts from the booking (or plan) already made, else the applicant's preference.
  const resetPlace = () => {
    if (!app) return
    if (app.interview?.mode === "office") {
      setPlaceMode("office")
      setPlaceLocation(app.interview.location)
    } else if (app.interview?.mode === "online") {
      setPlaceMode("online")
      setPlaceLocation("")
    } else if (app.plannedInterview.mode === "office") {
      setPlaceMode("office")
      setPlaceLocation(app.plannedInterview.location ?? "")
    } else {
      setPlaceMode(defaultInterviewMode(app.answers.interviewPreference))
      setPlaceLocation("")
    }
  }
  // Staff tutors are hired through an interview: approval opens once it has taken place.
  const canApprove = app?.status === "interview_scheduled" && app.interviewHeld
  const placeIncomplete = placeMode === "office" && placeLocation.trim().length < 5

  return (
    <>
      <Topbar variant="admin" breadcrumbOverrides={{ [applicationId]: app?.applicantName ?? "Application" }} />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-4xl space-y-4">
        {/* 2026-11-12: an unknown or mistyped id loaded nothing and kept the skeleton forever. Was:
        {isLoading || !app ? ( */}
        {isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-24 rounded-lg" />
            <Skeleton className="h-48 rounded-lg" />
          </div>
        ) : !app ? (
          <EmptyState
            icon={GraduationCapIcon}
            title="Application not found"
            description="This application doesn't exist, or the link is incomplete."
            actionLabel="Back to applications"
            actionHref="/admin/applications"
          />
        ) : (
          <>
            {/* Applicant header */}
            <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar className="h-12 w-12">
                      {app.applicantAvatar && <AvatarImage src={app.applicantAvatar} />}
                      <AvatarFallback className="bg-surface-strong text-fg">
                        {app.applicantName[0]?.toUpperCase() ?? "?"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h1 className="text-16 font-semibold truncate">{app.applicantName}</h1>
                        <StatusBadge status={app.status} />
                        <Badge variant="outline" className="text-[10px]">
                          Staff tutor job application
                        </Badge>
                      </div>
                      <p className="text-12 text-muted-foreground truncate">{app.applicantEmail}</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {app.applicantJoinedAt ? `Joined ${formatDate(app.applicantJoinedAt)} · ` : ""}
                        {app.applicantEnrollments} enrollment{app.applicantEnrollments === 1 ? "" : "s"} ·
                        Applied {formatDate(app.createdAt)}
                      </p>
                    </div>
                  </div>

                  {/* Actions — one gold primary (Approve), one danger (Reject),
                      everything else stays quiet as ghosts. */}
                  {isActive && (
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={assign.isPending}
                        onClick={() => {
                          if (
                            app.assignedToName &&
                            app.assignedToName !== `${me.firstName} ${me.lastName}`.trim()
                          ) {
                            // Clearing a colleague's claim deserves a pause.
                            setUnassignConfirmOpen(true)
                          } else {
                            assign.mutate(!app.assignedToName)
                          }
                        }}
                      >
                        {app.assignedToName ? (
                          <>
                            <Ban size={14} strokeWidth={2} />
                            Unassign ({app.assignedToName})
                          </>
                        ) : (
                          "Assign to me"
                        )}
                      </Button>
                      {app.status === "submitted" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={startReview.isPending}
                          onClick={() => startReview.mutate()}
                        >
                          Start review
                        </Button>
                      )}
                      {!app.interview && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setProposeError(null)
                            resetPlace()
                            // Local time, not UTC (live QA, 2026-11-12). Was: new Date(…).toISOString().slice(0, 16)
                            setScheduleMin(datetimeLocalValue(new Date(Date.now() + 5 * 60_000)))
                            setProposeOpen(true)
                          }}
                        >
                          Propose slots
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setScheduleError(null)
                          resetPlace()
                          // Local time, not UTC (live QA, 2026-11-12). Was: new Date(…).toISOString().slice(0, 16)
                          setScheduleMin(datetimeLocalValue(new Date(Date.now() + 5 * 60_000)))
                          setScheduleOpen(true)
                        }}
                      >
                        {app.interview ? "Reschedule interview" : "Schedule directly"}
                      </Button>
                      <Button
                        size="sm"
                        disabled={!canApprove}
                        title={canApprove ? undefined : "Approve after the interview has taken place"}
                        onClick={() => setDecisionDialog("approved")}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => setDecisionDialog("rejected")}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
                {app.proposedSlots.length > 0 && !app.interview && (
                  <div className="mt-3 rounded-lg border border-line-subtle bg-surface-hover px-3 py-2.5">
                    <p className="text-12 font-semibold">
                      Waiting on the applicant to pick a slot
                      {app.plannedInterview.mode === "office" ? " (at the office)" : " (online)"}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {app.proposedSlots
                        .map((s) =>
                          new Date(s.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
                        )
                        .join(" · ")}
                    </p>
                  </div>
                )}
                {isActive && !canApprove && (
                  <p className="text-[11px] text-muted-foreground mt-2">
                    {app.status === "interview_scheduled"
                      ? "Approve opens once the interview has taken place."
                      : "Interview this applicant, at the office or online, before approving. You can reject at any stage."}
                  </p>
                )}
                {actionError && (
                  <p className="text-12 text-error-text mt-2">{actionError}</p>
                )}
                {/* 2026-11-12: only while the application is open; a rejected one still read "Office
                    interview scheduled" (the timeline keeps the booking). Was:
                {app.interview?.mode === "office" && ( */}
                {isActive && app.interview?.mode === "office" && (
                  <div className="mt-3 rounded-lg border border-brand-solid/25 bg-brand-bg-subtle px-3 py-2.5">
                    <p className="text-12 font-semibold">Office interview scheduled</p>
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(app.interview.scheduledAt).toLocaleString("en-US", {
                        dateStyle: "full",
                        timeStyle: "short",
                      })}
                      {" · "}
                      {app.interview.location}
                    </p>
                  </div>
                )}
                {app.interview?.mode === "online" && (
                  <div className="mt-3 rounded-lg border border-brand-solid/25 bg-brand-bg-subtle px-3 py-2.5 flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <p className="text-12 font-semibold">Online interview scheduled</p>
                      <p className="text-[11px] text-muted-foreground">
                        {app.interview.scheduledAt
                          ? new Date(app.interview.scheduledAt).toLocaleString("en-US", {
                              dateStyle: "full",
                              timeStyle: "short",
                            })
                          : "Time not set"}
                      </p>
                    </div>
                    <Button
                      size="xs"
                      variant="outline"
                      render={<a href={app.interview.joinPath} />}
                    >
                      Open interview room
                    </Button>
                  </div>
                )}
                {app.status === "rejected" && app.decisionNote && (
                  <p className="text-12 text-muted-foreground mt-2 border-l-2 border-error-border pl-2">
                    Decision note: {app.decisionNote}
                  </p>
                )}
            </div>

            <div className="grid lg:grid-cols-5 gap-4">
              {/* Answers */}
              <div className="lg:col-span-3 space-y-4">
                <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4 space-y-4">
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Headline
                      </p>
                      <p className="text-14 font-medium">{app.answers.headline}</p>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1.5">
                        Expertise
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {app.answers.expertise.map((tag) => (
                          <Badge key={tag} variant="secondary" className="text-[10px]">
                            {tag}
                          </Badge>
                        ))}
                        {app.answers.experienceYears && (
                          <Badge variant="outline" className="text-[10px]">
                            {app.answers.experienceYears} yrs experience
                          </Badge>
                        )}
                      </div>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Can interview
                      </p>
                      <p className="text-14">
                        {app.answers.interviewPreference
                          ? INTERVIEW_PREFERENCE_LABEL[app.answers.interviewPreference]
                          : "Not asked (applied before office interviews) — confirm with the applicant"}
                      </p>
                    </div>
                    {(app.answers.school || app.answers.teachingTopic) && (
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                          Would teach
                        </p>
                        {app.answers.school && (
                          <p className="text-14 font-medium">{SCHOOL_BY_SLUG[app.answers.school].name}</p>
                        )}
                        {app.answers.teachingTopic && (
                          <p className="text-14 whitespace-pre-wrap leading-[1.625]">{app.answers.teachingTopic}</p>
                        )}
                      </div>
                    )}
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Experience
                      </p>
                      <p className="text-14 whitespace-pre-wrap leading-[1.625]">
                        {app.answers.experience}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Motivation
                      </p>
                      <p className="text-14 whitespace-pre-wrap leading-[1.625]">
                        {app.answers.motivation}
                      </p>
                    </div>
                    {app.answers.passion && (
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                          Passionate about teaching it
                        </p>
                        <p className="text-14">
                          <span className="font-medium">{app.answers.passion === "yes" ? "Yes" : "Somewhat"}</span>
                          {app.answers.passionReason && (
                            <span className="text-muted-foreground"> · {app.answers.passionReason}</span>
                          )}
                        </p>
                      </div>
                    )}
                    {app.answers.readyToCommit !== undefined && (
                      <div>
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                          Ready to bring learners to real understanding
                        </p>
                        <p className="text-14">{app.answers.readyToCommit ? "Confirmed" : "Not confirmed"}</p>
                      </div>
                    )}
                    <div className="space-y-1.5 pt-1 border-t border-line-subtle">
                      <LinkRow label="Portfolio" href={app.answers.portfolioUrl} />
                      <LinkRow label="Sample video" href={app.answers.sampleVideoUrl} />
                      {/* 2026-11-12: an uploaded PDF is private, opened through a signed link; a
                          pasted link (or a legacy public upload not yet moved) still shows as a link.
                      <LinkRow label="CV / credentials" href={app.answers.cvUrl} />
                      <LinkRow label="Additional document" href={app.answers.extraDocumentUrl} /> */}
                      {app.documents.cv ? (
                        <DocumentRow label="CV / credentials" action="View CV" applicationId={app.id} which="cv" />
                      ) : (
                        <LinkRow label="CV / credentials" href={app.answers.cvUrl} />
                      )}
                      {app.documents.extra ? (
                        <DocumentRow
                          label="Additional document"
                          action="View document"
                          applicationId={app.id}
                          which="extra"
                        />
                      ) : (
                        <LinkRow label="Additional document" href={app.answers.extraDocumentUrl} />
                      )}
                      <LinkRow label="LinkedIn" href={app.answers.linkedin} />
                      <LinkRow label="Twitter / X" href={app.answers.twitter} />
                      <LinkRow label="Website" href={app.answers.website} />
                    </div>
                </div>
              </div>

              {/* Notes + timeline */}
              <div className="lg:col-span-2 space-y-4">
                {/* Interview scorecard */}
                {isActive && (
                  <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="text-14 font-semibold">Interview scorecard</h2>
                        {app.scorecard && (
                          <span className="text-[10px] text-muted-foreground">
                            {app.scorecard.byName}
                          </span>
                        )}
                      </div>
                      {(
                        [
                          ["Expertise depth", scDepth, setScDepth],
                          ["Communication", scComms, setScComms],
                          ["Production readiness", scProd, setScProd],
                        ] as const
                      ).map(([label, value, setter]) => (
                        <div key={label} className="flex items-center justify-between gap-2">
                          <span className="text-12">{label}</span>
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() => setter(n)}
                                className={`h-6 w-6 rounded-xs text-[10px] font-semibold border transition-colors ${
                                  value >= n
                                    ? "bg-brand-solid text-brand-on-solid border-transparent"
                                    : "border-line-subtle text-fg-muted hover:bg-surface-hover"
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      {/* Same chip anatomy as FilterChips, but the selected fill
                          carries the recommendation's meaning (success/danger). */}
                      <div className="flex items-center gap-1.5 pt-1">
                        {(["approve", "unsure", "reject"] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => setScRec(r)}
                            className={`text-12 px-2.5 py-1 rounded-full border capitalize transition-colors ${
                              scRec === r
                                ? r === "approve"
                                  ? "bg-success-bg-subtle text-success-text border-success-border font-medium"
                                  : r === "reject"
                                    ? "bg-error-bg-subtle text-error-text border-error-border font-medium"
                                    : "bg-brand-solid text-brand-on-solid border-transparent font-medium"
                                : "border-line-subtle text-fg-muted hover:bg-surface-hover hover:text-fg"
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                      <Textarea
                        value={scNotes}
                        onChange={(e) => setScNotes(e.target.value)}
                        placeholder="Interview impressions…"
                        className="text-12 min-h-14"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full"
                        disabled={saveScorecard.isPending}
                        onClick={() => saveScorecard.mutate()}
                      >
                        {saveScorecard.isPending ? "Saving…" : scSaved ? "Saved" : "Save scorecard"}
                      </Button>
                  </div>
                )}

                {(isActive || app.demo) && (
                  <TeachingDemoCard
                    applicationId={applicationId}
                    status={app.status}
                    demo={app.demo}
                    onChanged={invalidate}
                  />
                )}

                <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4">
                    <h2 className="text-14 font-semibold mb-2">Reviewer notes</h2>
                    <div className="space-y-2 mb-3">
                      {app.reviewerNotes.length === 0 ? (
                        <p className="text-12 text-muted-foreground">No notes yet.</p>
                      ) : (
                        app.reviewerNotes.map((n, i) => (
                          <div key={i} className="rounded-lg bg-surface-hover px-2.5 py-2">
                            <p className="text-12 whitespace-pre-wrap">{n.note}</p>
                            <p className="text-[10px] text-muted-foreground mt-1">
                              {n.byName} · {formatDateTime(n.at)}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                    <Textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Add an internal note…"
                      className="text-12 min-h-16"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-2 w-full"
                      disabled={!note.trim() || addNote.isPending}
                      onClick={() => addNote.mutate()}
                    >
                      {addNote.isPending ? "Saving…" : "Add note"}
                    </Button>
                </div>

                <div className="rounded-lg border border-line-subtle bg-surface-elevated p-4">
                    <h2 className="text-14 font-semibold mb-2">Timeline</h2>
                    <div className="space-y-2">
                      {app.history.map((h, i) => (
                        <div key={i} className="flex items-start gap-2">
                          <span className="h-1.5 w-1.5 rounded-full bg-brand-solid mt-1.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-12 font-medium capitalize">
                              {h.status.replace(/_/g, " ")}
                              {h.by ? ` — ${h.by}` : ""}
                            </p>
                            {h.note && (
                              <p className="text-[11px] text-muted-foreground">{h.note}</p>
                            )}
                            <p className="text-[10px] text-muted-foreground/70">
                              {formatDateTime(h.at)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                </div>
              </div>
            </div>
          </>
        )}
        </div>
      </div>

      {/* Unassign confirm — only shown when clearing another admin's claim */}
      <Dialog open={unassignConfirmOpen} onOpenChange={setUnassignConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unassign {app?.assignedToName}?</DialogTitle>
            <DialogDescription>
              This application is claimed by {app?.assignedToName}, not you. Unassigning removes
              it from their queue — check with them before taking it over.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setUnassignConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={assign.isPending}
              onClick={() => assign.mutate(false)}
            >
              {assign.isPending ? "Unassigning…" : "Unassign anyway"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Schedule interview dialog */}
      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {app?.interview ? "Reschedule interview" : "Schedule interview"}
            </DialogTitle>
            <DialogDescription>
              {placeMode === "office"
                ? `${app?.applicantName ?? "The applicant"} gets an email (with a calendar file) and an in-app notice with the time and this address.`
                : `Creates a private interview room with a waiting room. ${app?.applicantName ?? "The applicant"} gets an email + in-app invite with the join link; you start the call by opening the room at the scheduled time.`}
            </DialogDescription>
          </DialogHeader>
          <InterviewPlaceFields
            mode={placeMode}
            location={placeLocation}
            onMode={setPlaceMode}
            onLocation={setPlaceLocation}
          />
          <Input
            type="datetime-local"
            value={scheduleAt}
            onChange={(e) => setScheduleAt(e.target.value)}
            min={scheduleMin}
          />
          {scheduleError && <p className="text-12 text-error-text">{scheduleError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setScheduleOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!scheduleAt || placeIncomplete || schedule.isPending}
              onClick={() => schedule.mutate()}
            >
              {schedule.isPending
                ? "Scheduling…"
                : app?.interview
                  ? "Reschedule & notify"
                  : "Schedule & invite"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Propose slots dialog */}
      <Dialog open={proposeOpen} onOpenChange={setProposeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Propose interview slots</DialogTitle>
            <DialogDescription>
              Offer up to three times — {app?.applicantName} picks one from their status page
              {placeMode === "office"
                ? " and the office interview is booked at this address."
                : " and the interview room is created automatically."}
            </DialogDescription>
          </DialogHeader>
          <InterviewPlaceFields
            mode={placeMode}
            location={placeLocation}
            onMode={setPlaceMode}
            onLocation={setPlaceLocation}
          />
          <div className="space-y-2">
            {proposeSlots.map((v, i) => (
              <Input
                key={i}
                type="datetime-local"
                value={v}
                min={scheduleMin}
                onChange={(e) =>
                  setProposeSlots((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))
                }
              />
            ))}
          </div>
          {proposeError && <p className="text-12 text-error-text">{proposeError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setProposeOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={propose.isPending || placeIncomplete || proposeSlots.every((s) => !s)}
              onClick={() => propose.mutate()}
            >
              {propose.isPending ? "Sending…" : "Send to applicant"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Decision dialog */}
      <Dialog open={decisionDialog !== null} onOpenChange={(open) => !open && setDecisionDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decisionDialog === "approved" ? "Approve application" : "Reject application"}
            </DialogTitle>
            <DialogDescription>
              {decisionDialog === "approved"
                ? `You're hiring ${app?.applicantName} as a staff tutor. They become an INSTRUCTOR immediately: their instructor portal unlocks and their profile is seeded from this application. They teach Academy students once you assign them to a program.`
                : `${app?.applicantName} will be notified. They can apply again after 30 days.`}
            </DialogDescription>
          </DialogHeader>
          {decisionDialog === "rejected" && (
            <FilterChips
              value={rejectionReason}
              onChange={setRejectionReason}
              options={REJECTION_REASONS}
            />
          )}
          <Textarea
            value={decisionNote}
            onChange={(e) => setDecisionNote(e.target.value)}
            placeholder={
              decisionDialog === "approved"
                ? "Optional welcome note (included in the email)…"
                : "Reason details (required — included in the email)…"
            }
            className="text-12 min-h-20"
          />
          {actionError && <p className="text-12 text-error-text">{actionError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDecisionDialog(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant={decisionDialog === "rejected" ? "destructive" : "default"}
              disabled={
                decide.isPending || (decisionDialog === "rejected" && !decisionNote.trim())
              }
              onClick={() => decisionDialog && decide.mutate(decisionDialog)}
            >
              {decide.isPending
                ? "Saving…"
                : decisionDialog === "approved"
                  ? "Approve & promote"
                  : "Reject application"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
