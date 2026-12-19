"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { UserPlusIcon } from "@/components/icons"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  adminAddTeachingFaculty,
  adminCancelFacultyInvite,
  adminListTeachingFaculty,
  adminRemoveTeachingFaculty,
  adminSetTeachingPlans,
  type TeachingFacultyMember,
} from "@/lib/actions/admin-courses"
import { PACKAGE_KEYS, PACKAGE_LABEL } from "@/lib/entitlements"
import type { PackageKey } from "@/lib/db/models/course"

/*
 * A program's teaching faculty on its admin edit page (owner, 2026-10-19).
 * Assigned faculty run the program's classes, mentorship and grading
 * (lib/teaching.ts); ownership and the sales share stay with its owner. Each
 * member teaches every plan unless an admin limits them to some (2026-12-13).
 */

const SECTION = "rounded-[20px] border border-ws-hairline bg-ws-surface p-5"

export function TeachingFacultyCard({ courseId, courseTitle }: { courseId: string; courseTitle: string }) {
  const queryClient = useQueryClient()
  const queryKey = ["admin", "teaching-faculty", courseId] as const
  const [email, setEmail] = React.useState("")
  const [addError, setAddError] = React.useState<string | null>(null)
  // The email is a student's: the admin confirms before they become an instructor.
  const [canPromote, setCanPromote] = React.useState(false)
  const [addNote, setAddNote] = React.useState<string | null>(null)
  const [removing, setRemoving] = React.useState<TeachingFacultyMember | null>(null)
  const [removeError, setRemoveError] = React.useState<string | null>(null)

  const { data, isLoading } = useQuery({ queryKey, queryFn: () => adminListTeachingFaculty(courseId) })
  const refresh = () => queryClient.invalidateQueries({ queryKey })

  const add = useMutation({
    mutationFn: (input: { email: string; makeInstructor: boolean }) =>
      adminAddTeachingFaculty(courseId, input.email, input.makeInstructor),
    onSuccess: (res, input) => {
      if (!res.success) {
        setAddError(res.error)
        setCanPromote(res.canPromote === true)
        return
      }
      setAddError(null)
      setCanPromote(false)
      setAddNote(
        !res.data.invited
          ? "Added. They can schedule classes from their instructor dashboard."
          : res.data.emailed
            ? `Invite emailed to ${input.email.trim()}. They join this program when they create their account with that email.`
            : `Invited, but the email to ${input.email.trim()} didn't send. Ask them to create a WorldStreet account with that email.`
      )
      setEmail("")
      void refresh()
    },
    onError: () => setAddError("Couldn't add them to this program"),
  })

  const cancelInvite = useMutation({
    mutationFn: (invitedEmail: string) => adminCancelFacultyInvite(courseId, invitedEmail),
    onSuccess: (res) => {
      setAddError(res.success ? null : res.error)
      void refresh()
    },
    onError: () => setAddError("Couldn't cancel the invite"),
  })

  const remove = useMutation({
    mutationFn: (member: TeachingFacultyMember) => adminRemoveTeachingFaculty(courseId, member.id),
    onSuccess: (res) => {
      if (!res.success) {
        setRemoveError(res.error)
        return
      }
      setRemoveError(null)
      setRemoving(null)
      void refresh()
    },
    onError: () => setRemoveError("Couldn't remove them from this program"),
  })

  const [plansError, setPlansError] = React.useState<string | null>(null)
  const setPlans = useMutation({
    mutationFn: (input: { member: TeachingFacultyMember; plans: PackageKey[] }) =>
      adminSetTeachingPlans(courseId, input.member.id, input.plans),
    onSuccess: (res) => {
      setPlansError(res.success ? null : res.error)
      void refresh()
    },
    onError: () => setPlansError("Couldn't save their plans"),
  })

  /** Tick or untick one plan. The last ticked plan stays: a tutor always teaches at least one. */
  function togglePlan(member: TeachingFacultyMember, key: PackageKey) {
    const current = member.plans ?? [...PACKAGE_KEYS]
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key]
    if (next.length === 0 || setPlans.isPending) return
    setPlans.mutate({ member, plans: next })
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!email.trim() || add.isPending) return
    setAddError(null)
    setAddNote(null)
    setCanPromote(false)
    add.mutate({ email, makeInstructor: false })
  }

  const members = data?.success ? data.data : []
  const invited = data?.success ? data.invited : []

  return (
    <section aria-labelledby="teaching-faculty-heading" className={SECTION}>
      <h2 id="teaching-faculty-heading" className="text-sm font-semibold">
        Instructors (teaching faculty) · <span className="tabular-nums">{data?.success ? members.length : "—"}</span>
      </h2>
      <p className="mt-1 text-[13px] text-ws-muted">
        Assigned faculty run this program&apos;s classes, mentorship and grading. The program&apos;s owner doesn&apos;t
        change, and their pay is entered under Instructor pay. Untick a plan and that plan&apos;s learners go to the faculty who still teach it.
        To add an instructor, type their email below. If they have no account yet, they get an email invite.
      </p>

      <div className="mt-3 divide-y divide-ws-hairline">
        {isLoading ? (
          Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="my-2 h-12 rounded-lg" />)
        ) : data && !data.success ? (
          <p className="py-3 text-sm text-ws-danger">{data.error}</p>
        ) : members.length === 0 && invited.length === 0 ? (
          <p className="py-3 text-sm text-ws-muted">No faculty assigned yet.</p>
        ) : (
          members.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar className="h-8 w-8 shrink-0">
                  {m.avatarUrl && <AvatarImage src={m.avatarUrl} alt="" />}
                  <AvatarFallback className="bg-ws-chip text-[11px] text-ws-primary">
                    {m.name[0]?.toUpperCase() ?? "?"}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{m.name}</p>
                  <p className="truncate text-xs text-ws-muted">{m.email}</p>
                </div>
                {!m.teaching && (
                  <Badge variant="outline" className="text-[10px]">
                    Not faculty · not teaching
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label={`Plans ${m.name} teaches`} className="flex flex-wrap gap-1.5">
                  {PACKAGE_KEYS.map((key) => {
                    const on = !m.plans || m.plans.includes(key)
                    const last = on && (m.plans ?? PACKAGE_KEYS).length === 1
                    return (
                      <Button
                        key={key}
                        type="button"
                        size="sm"
                        variant={on ? "secondary" : "outline"}
                        aria-pressed={on}
                        disabled={setPlans.isPending || last}
                        title={last ? "They teach at least one plan. Remove them to stop them teaching." : undefined}
                        className={on ? undefined : "text-ws-muted line-through"}
                        onClick={() => togglePlan(m, key)}
                      >
                        {PACKAGE_LABEL[key]}
                      </Button>
                    )
                  })}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setRemoveError(null)
                    setRemoving(m)
                  }}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))
        )}
        {invited.map((invitedEmail) => (
          <div key={invitedEmail} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-3">
              <p className="truncate text-sm font-medium">{invitedEmail}</p>
              <Badge variant="outline" className="text-[10px]">
                Invited · no account yet
              </Badge>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={cancelInvite.isPending}
              onClick={() => cancelInvite.mutate(invitedEmail)}
            >
              Cancel invite
            </Button>
          </div>
        ))}
      </div>

      {plansError && (
        <p role="alert" className="mt-2 text-xs text-ws-danger">
          {plansError}
        </p>
      )}

      <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3">
        <div className="w-full max-w-sm space-y-1.5">
          <Label htmlFor="teaching-faculty-email">Instructor email</Label>
          <Input
            id="teaching-faculty-email"
            type="text"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setCanPromote(false)
            }}
            placeholder="name@example.com"
            className="h-10 text-sm"
          />
        </div>
        <Button type="submit" variant="outline" disabled={add.isPending || !email.trim()}>
          <UserPlusIcon size={16} aria-hidden />
          {add.isPending ? "Adding…" : "Add instructor"}
        </Button>
      </form>
      {addError && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2">
          <p className={canPromote ? "text-xs" : "text-xs text-ws-danger"}>{addError}</p>
          {canPromote && (
            <Button
              type="button"
              size="sm"
              disabled={add.isPending}
              onClick={() => add.mutate({ email, makeInstructor: true })}
            >
              Make instructor and add
            </Button>
          )}
        </div>
      )}
      {addNote && !addError && (
        <p role="status" className="mt-2 text-xs text-ws-muted">
          {addNote}
        </p>
      )}

      <Dialog open={removing !== null} onOpenChange={(open) => !open && !remove.isPending && setRemoving(null)}>
        <DialogContent>
          {removing && (
            <>
              <DialogHeader>
                <DialogTitle>{`Remove ${removing.name} from ${courseTitle}?`}</DialogTitle>
                <DialogDescription>
                  They stop teaching it straight away: its classes, mentorship, grading and students leave their
                  dashboard, and they&apos;re told. Their scheduled classes on this program are cancelled. You can
                  add them again later.
                </DialogDescription>
              </DialogHeader>
              {removeError && <p className="text-xs text-ws-danger">{removeError}</p>}
              <DialogFooter>
                <Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => setRemoving(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(removing)}
                >
                  {remove.isPending ? "Removing…" : "Remove"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
