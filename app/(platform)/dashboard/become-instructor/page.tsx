"use client"
import { Glyph, ArrowLeft01Icon, ArrowRight01Icon, Cancel01Icon, CheckmarkCircle02Icon, Mortarboard01Icon, Upload04Icon } from "@/components/icons"

import * as React from "react"
import Link from "next/link"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"


import { Topbar } from "@/components/platform/topbar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Skeleton } from "@/components/ui/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useUser } from "@/components/providers/user-provider"
import {
  submitInstructorApplication,
  getMyInstructorApplication,
  withdrawInstructorApplication,
  pickInterviewSlot,
  type ApplicationAnswersInput,
} from "@/lib/actions/applications"
import { getVideoUploadUrl, getDocumentUploadUrl } from "@/lib/actions/upload"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { BRAND } from "@/lib/brand"
import { APPLICATION_STEPS, trackerFor } from "@/lib/application-tracker"
import { SCHOOLS, type SchoolSlug } from "@/lib/schools"
import type { ApplicationPassion } from "@/lib/db/models"
import {
  HIRING_OPEN,
  INTERVIEW_PREFERENCES,
  INTERVIEW_PREFERENCE_LABEL,
  type InterviewPreference,
} from "@/lib/careers"

/* v2 surfaces: 20px cards on the card fill — no outline in dark, hairline in
   light — and a 44/40px control height shared by fields and their buttons. */
const PANEL = "rounded-[20px] border border-line-subtle bg-card dark:border-transparent"
const CONTROL_BUTTON = "h-11 md:h-10 px-4 text-[13px]"

/* ── Field shell: label → control → hint, one rhythm for every field ── */

function FormField({
  label,
  htmlFor,
  required,
  hint,
  count,
  children,
}: {
  label: string
  htmlFor?: string
  required?: boolean
  hint?: React.ReactNode
  /** Right-aligned live counter under the control, e.g. "120 / 2000". */
  count?: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>
        {label}
        {required && (
          <span className="text-destructive" aria-hidden>
            *
          </span>
        )}
      </Label>
      {children}
      {(hint || count) && (
        <div className="flex items-start justify-between gap-4 text-[12.5px] leading-[1.625] text-muted-foreground">
          <span>{hint}</span>
          {count && <span className="shrink-0 tabular-nums">{count}</span>}
        </div>
      )}
    </div>
  )
}

/* ── Upload-or-paste field (sample video / CV) ── */

/** An uploaded application PDF (2026-11-12): its private-bucket key, never a URL, and the file's name for the chip. */
type UploadedDocument = { key: string; name: string }

function UploadField({
  label,
  accept,
  kind,
  value,
  onChange,
  placeholder,
  uploaded,
  onUploaded,
}: {
  label: string
  accept: string
  kind: "video" | "document"
  value: string
  onChange: (v: string) => void
  placeholder: string
  /** Documents only: the uploaded PDF, held privately, shown as a chip instead of a link. */
  uploaded?: UploadedDocument | null
  onUploaded?: (doc: UploadedDocument | null) => void
}) {
  const id = React.useId()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = React.useState(false)
  const [uploadError, setUploadError] = React.useState<string | null>(null)

  const handleFile = async (file: File) => {
    setUploading(true)
    setUploadError(null)
    try {
      // 2026-11-12: a PDF now goes to the private bucket and comes back as a key, not a public link.
      // const presign =
      //   kind === "video"
      //     ? await getVideoUploadUrl(file.name, file.type)
      //     : await getDocumentUploadUrl(file.name, file.type)
      if (kind === "document") {
        const doc = await getDocumentUploadUrl(file.name, file.type, file.size)
        if (!doc.success || !doc.uploadUrl || !doc.key) {
          setUploadError(doc.error ?? "Upload failed")
          return
        }
        const put = await fetch(doc.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type },
          body: file,
        })
        if (!put.ok) {
          setUploadError("Upload failed — try again")
          return
        }
        onUploaded?.({ key: doc.key, name: file.name })
        onChange("")
        return
      }
      const presign = await getVideoUploadUrl(file.name, file.type)
      if (!presign.success || !presign.uploadUrl || !presign.publicUrl) {
        setUploadError(presign.error ?? "Upload failed")
        return
      }
      const res = await fetch(presign.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      })
      if (!res.ok) {
        setUploadError("Upload failed — try again")
        return
      }
      onChange(presign.publicUrl)
    } catch {
      setUploadError("Upload failed — try again")
    } finally {
      setUploading(false)
    }
  }

  return (
    <FormField
      label={label}
      htmlFor={uploaded ? undefined : id}
      // 2026-11-12: documents say who can open an uploaded PDF, and its size limit.
      // hint={uploadError ? <span className="text-destructive">{uploadError}</span> : undefined}
      hint={
        uploadError ? (
          <span className="text-destructive">{uploadError}</span>
        ) : kind === "document" ? (
          "An uploaded PDF (up to 25 MB) is private: only you and the review team can open it."
        ) : undefined
      }
    >
      <div className="flex gap-2.5">
        {/* <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} /> */}
        {uploaded ? (
          <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-input px-3.5 text-[14px] md:h-10">
            <Glyph icon={CheckmarkCircle02Icon} className="size-4 shrink-0" />
            <span className="truncate">{uploaded.name}</span>
            {/* 2026-11-12: on a phone the word left the file name a single letter ("T…"); the check says it. */}
            {/* <span className="shrink-0 text-[12.5px] text-muted-foreground">Uploaded</span> */}
            <span className="shrink-0 text-[12.5px] text-muted-foreground max-sm:sr-only">Uploaded</span>
          </div>
        ) : (
          <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        )}
        {uploaded && (
          <Button
            type="button"
            variant="ghost"
            // 2026-11-12: a square icon button, so the file name keeps the room.
            // className={CONTROL_BUTTON}
            className={`${CONTROL_BUTTON} max-sm:w-11 max-sm:px-0`}
            aria-label={`Remove ${uploaded.name}`}
            disabled={uploading}
            onClick={() => onUploaded?.(null)}
          >
            <Glyph icon={Cancel01Icon} className="size-4" />
          </Button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void handleFile(f)
            e.target.value = ""
          }}
        />
        <Button
          type="button"
          variant="outline"
          className={CONTROL_BUTTON}
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          <Glyph icon={Upload04Icon} className="size-4" />
          {/* 2026-11-12: an uploaded PDF can be swapped for another. */}
          {/* {uploading ? "Uploading…" : "Upload"} */}
          {uploading ? "Uploading…" : uploaded ? "Replace" : "Upload"}
        </Button>
      </div>
    </FormField>
  )
}

const EXPERIENCE_OPTIONS = ["<1", "1-3", "3-5", "5+"]
const PASSION_OPTIONS: { value: ApplicationPassion; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "somewhat", label: "Somewhat" },
]
const SCHOOL_ITEMS = SCHOOLS.map((s) => ({ value: s.slug, label: s.name }))

/* ── Status tracker ── */

function StatusTracker({ status, demoRequested }: { status: string; demoRequested: boolean }) {
  const { steps, current } = trackerFor(status, demoRequested)
  return (
    <ol className="flex items-start gap-2">
      {steps.map((step, i) => (
        <React.Fragment key={step.key}>
          <li className="flex min-w-0 flex-col items-center gap-2" aria-current={i === current ? "step" : undefined}>
            <span
              className={`flex size-8 items-center justify-center rounded-full text-[12px] font-semibold tabular-nums transition-colors ${
                i < current
                  ? "bg-primary text-primary-foreground"
                  : i === current
                    ? "bg-primary/15 text-primary ring-1 ring-primary/50"
                    : "bg-surface-default text-muted-foreground"
              }`}
            >
              {i < current ? <Glyph icon={CheckmarkCircle02Icon} className="size-4" /> : i + 1}
            </span>
            <span
              className={`text-center text-[12px] leading-[1.25] max-sm:max-w-[4.75rem] ${
                i <= current ? "font-medium text-foreground" : "text-muted-foreground"
              }`}
            >
              {step.label}
            </span>
          </li>
          {i < steps.length - 1 && (
            <li aria-hidden className={`mt-4 h-px flex-1 ${i < current ? "bg-primary" : "bg-border"}`} />
          )}
        </React.Fragment>
      ))}
    </ol>
  )
}

/* ── Multi-step application form ── */

const STEPS = [
  { title: "Your expertise", description: "How students will find you, and what you know best." },
  { title: "Experience & motivation", description: "Tell the review team about your background." },
  { title: "Interview & submit", description: "How we can interview you, plus a sample video or CV." },
]

function ApplicationForm({ onSubmitted }: { onSubmitted: () => void }) {
  const ids = {
    headline: React.useId(),
    expertise: React.useId(),
    experience: React.useId(),
    motivation: React.useId(),
    teachingTopic: React.useId(),
    passionReason: React.useId(),
    portfolio: React.useId(),
    linkedin: React.useId(),
    twitter: React.useId(),
    website: React.useId(),
  }
  const [step, setStep] = React.useState(0)
  const [error, setError] = React.useState<string | null>(null)

  const [headline, setHeadline] = React.useState("")
  const [expertiseInput, setExpertiseInput] = React.useState("")
  const [expertise, setExpertise] = React.useState<string[]>([])
  const [experienceYears, setExperienceYears] = React.useState("")
  const [experience, setExperience] = React.useState("")
  const [motivation, setMotivation] = React.useState("")
  const [portfolioUrl, setPortfolioUrl] = React.useState("")
  const [linkedin, setLinkedin] = React.useState("")
  const [twitter, setTwitter] = React.useState("")
  const [website, setWebsite] = React.useState("")
  const [sampleVideoUrl, setSampleVideoUrl] = React.useState("")
  const [cvUrl, setCvUrl] = React.useState("")
  const [school, setSchool] = React.useState<SchoolSlug | "">("")
  const [teachingTopic, setTeachingTopic] = React.useState("")
  const [passion, setPassion] = React.useState<ApplicationPassion | "">("")
  const [passionReason, setPassionReason] = React.useState("")
  const [readyToCommit, setReadyToCommit] = React.useState(false)
  const [extraDocumentUrl, setExtraDocumentUrl] = React.useState("")
  // 2026-11-12: uploaded PDFs, held privately (key + file name), beside the pasted links above.
  const [cvFile, setCvFile] = React.useState<UploadedDocument | null>(null)
  const [extraFile, setExtraFile] = React.useState<UploadedDocument | null>(null)
  const [termsAccepted, setTermsAccepted] = React.useState(false)
  const [interviewPreference, setInterviewPreference] = React.useState<InterviewPreference | "">("")

  const submit = useMutation({
    mutationFn: (input: ApplicationAnswersInput) => submitInstructorApplication(input),
    onSuccess: (res) => {
      if (!res.success) {
        setError(res.error ?? "Failed to submit")
      } else {
        setError(null)
        onSubmitted()
      }
    },
  })

  const addExpertise = () => {
    const tag = expertiseInput.trim()
    if (tag && !expertise.includes(tag) && expertise.length < 8) {
      setExpertise((prev) => [...prev, tag])
    }
    setExpertiseInput("")
  }

  // What stands between the student and the next step — said beside the CTA
  // instead of leaving a silent disabled button.
  const blocker =
    step === 0
      ? headline.trim().length < 10
        ? "Headline needs at least 10 characters"
        : expertise.length === 0
          ? "Add at least one area of expertise"
          : !experienceYears
            ? "Pick your years of experience"
            : !school
              ? "Choose the school you'd teach in"
              : teachingTopic.trim().length < 10
                ? "Say what you'd teach in at least 10 characters"
                : null
      : step === 1
        ? experience.trim().length < 50
          ? "Experience needs at least 50 characters"
          : motivation.trim().length < 50
            ? "Motivation needs at least 50 characters"
            : !passion
              ? "Tell us if you're passionate about it"
              : passionReason.trim().length < 10
                ? "Add a line on why (at least 10 characters)"
                : !readyToCommit
                  ? "Confirm you're ready to commit"
                  : null
        : !interviewPreference
          ? "Choose how we can interview you"
          : !termsAccepted
            ? "Accept the instructor terms to submit"
            : null

  return (
    <section className={`${PANEL} p-6 sm:p-8`}>
      {/* Step indicator */}
      <ol className="flex items-center gap-3">
        {STEPS.map((s, i) => (
          <React.Fragment key={s.title}>
            <li className="flex items-center gap-2.5" aria-current={i === step ? "step" : undefined}>
              <span
                className={`flex size-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold tabular-nums transition-colors ${
                  i <= step ? "bg-primary text-primary-foreground" : "bg-surface-default text-muted-foreground"
                }`}
              >
                {i < step ? <Glyph icon={CheckmarkCircle02Icon} className="size-3.5" /> : i + 1}
              </span>
              <span
                className={`hidden text-[13px] md:inline ${
                  i === step ? "font-medium text-foreground" : "text-muted-foreground"
                }`}
              >
                {s.title}
              </span>
            </li>
            {i < STEPS.length - 1 && <li aria-hidden className="h-px min-w-4 flex-1 bg-border" />}
          </React.Fragment>
        ))}
      </ol>

      <div className="mt-8 space-y-1">
        <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Step {step + 1} of {STEPS.length}
        </p>
        <h2 className="font-display text-[20px] font-semibold tracking-[-0.01em] text-foreground">
          {STEPS[step].title}
        </h2>
        <p className="text-[14px] text-muted-foreground">{STEPS[step].description}</p>
      </div>

      <div className="mt-7 space-y-6">
        {/* Step 0: expertise */}
        {step === 0 && (
          <>
            <FormField
              label="Professional headline"
              htmlFor={ids.headline}
              required
              hint="Shown on your public instructor profile. At least 10 characters."
              count={`${headline.trim().length} / 120`}
            >
              <Input
                id={ids.headline}
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder='e.g. "Senior DeFi analyst & on-chain researcher"'
                maxLength={120}
              />
            </FormField>

            <FormField
              label="Areas of expertise"
              htmlFor={ids.expertise}
              required
              hint="Press Enter or comma to add. Up to 8."
            >
              <div className="flex gap-2.5">
                <Input
                  id={ids.expertise}
                  value={expertiseInput}
                  onChange={(e) => setExpertiseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault()
                      addExpertise()
                    }
                  }}
                  placeholder="e.g. Technical Analysis"
                />
                <Button type="button" variant="outline" className={CONTROL_BUTTON} onClick={addExpertise}>
                  Add
                </Button>
              </div>
              {expertise.length > 0 && (
                <ul className="flex flex-wrap items-center gap-2 pt-1">
                  {expertise.map((tag) => (
                    <li
                      key={tag}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent pl-3 pr-1.5 text-[13px] font-medium text-foreground"
                    >
                      {tag}
                      <button
                        type="button"
                        onClick={() => setExpertise((prev) => prev.filter((t) => t !== tag))}
                        aria-label={`Remove ${tag}`}
                        className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Glyph icon={Cancel01Icon} className="size-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </FormField>

            <FormField label="Years of experience" required>
              <div role="radiogroup" aria-label="Years of experience" className="grid grid-cols-4 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
                {EXPERIENCE_OPTIONS.map((opt) => {
                  const selected = experienceYears === opt
                  return (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setExperienceYears(opt)}
                      className={`h-10 rounded-full border px-2 text-[13px] sm:min-w-20 sm:px-4 font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
                        selected
                          ? "border-[var(--color-green-300)] bg-[var(--color-green-50)] text-[var(--color-green-700)] dark:border-foreground dark:bg-foreground dark:text-background"
                          : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {opt} yrs
                    </button>
                  )
                })}
              </div>
            </FormField>

            <FormField label="Which school would you teach in?" required>
              <Select
                items={SCHOOL_ITEMS}
                value={school || null}
                onValueChange={(v) => setSchool((v ?? "") as SchoolSlug | "")}
              >
                <SelectTrigger className="w-full" aria-label="Which school would you teach in?">
                  <SelectValue placeholder="Choose a school" />
                </SelectTrigger>
                <SelectContent>
                  {SCHOOLS.map((s) => (
                    <SelectItem key={s.slug} value={s.slug}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>

            <FormField
              label="What exactly would you like to teach?"
              htmlFor={ids.teachingTopic}
              required
              hint="The subject, the level and who it's for. At least 10 characters."
              count={`${teachingTopic.trim().length} / 200`}
            >
              <Input
                id={ids.teachingTopic}
                value={teachingTopic}
                onChange={(e) => setTeachingTopic(e.target.value)}
                placeholder='e.g. "Forex price action for complete beginners"'
                maxLength={200}
              />
            </FormField>
          </>
        )}

        {/* Step 1: experience + motivation */}
        {step === 1 && (
          <>
            <FormField
              label="Tell us about your experience"
              htmlFor={ids.experience}
              required
              hint="At least 50 characters."
              count={`${experience.trim().length} / 2000`}
            >
              <Textarea
                id={ids.experience}
                value={experience}
                onChange={(e) => setExperience(e.target.value)}
                placeholder="Your trading or teaching background, credentials, notable work…"
                className="min-h-36"
                maxLength={2000}
              />
            </FormField>
            <FormField
              label={`Why do you want to teach on ${BRAND.name}?`}
              htmlFor={ids.motivation}
              required
              hint="At least 50 characters."
              count={`${motivation.trim().length} / 2000`}
            >
              <Textarea
                id={ids.motivation}
                value={motivation}
                onChange={(e) => setMotivation(e.target.value)}
                placeholder="What will you teach, and why are you the right person to teach it?"
                className="min-h-36"
                maxLength={2000}
              />
            </FormField>

            <FormField label="Are you passionate about teaching it?" required>
              <div role="radiogroup" aria-label="Are you passionate about teaching it?" className="flex flex-wrap gap-2.5">
                {PASSION_OPTIONS.map((opt) => {
                  const selected = passion === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setPassion(opt.value)}
                      className={`h-10 min-w-24 rounded-full border px-4 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
                        selected
                          ? "border-[var(--color-green-300)] bg-[var(--color-green-50)] text-[var(--color-green-700)] dark:border-foreground dark:bg-foreground dark:text-background"
                          : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </FormField>

            <FormField
              label="Why? One line is enough"
              htmlFor={ids.passionReason}
              required
              count={`${passionReason.trim().length} / 200`}
            >
              <Input
                id={ids.passionReason}
                value={passionReason}
                onChange={(e) => setPassionReason(e.target.value)}
                placeholder="What keeps you coming back to this subject?"
                maxLength={200}
              />
            </FormField>

            <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-border p-4 transition-colors hover:bg-accent/40">
              <input
                type="checkbox"
                checked={readyToCommit}
                onChange={(e) => setReadyToCommit(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="text-[13px] leading-[1.625] text-muted-foreground">
                I&apos;m ready to commit to bringing my learners to a place of real understanding: staying with
                them until the subject makes sense, not just until the material is covered.
              </span>
            </label>
          </>
        )}

        {/* Step 2: interview, links and submit */}
        {step === 2 && (
          <>
            <FormField label="How can we interview you?" required>
              <div role="radiogroup" aria-label="How can we interview you?" className="flex flex-wrap gap-2.5">
                {INTERVIEW_PREFERENCES.map((value) => {
                  const selected = interviewPreference === value
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setInterviewPreference(value)}
                      className={`h-10 rounded-full border px-4 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
                        selected
                          ? "border-[var(--color-green-300)] bg-[var(--color-green-50)] text-[var(--color-green-700)] dark:border-foreground dark:bg-foreground dark:text-background"
                          : "border-border text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {INTERVIEW_PREFERENCE_LABEL[value]}
                    </button>
                  )
                })}
              </div>
              <p className="mt-2 text-[12.5px] leading-[1.625] text-muted-foreground">
                We interview every shortlisted applicant before deciding: in person at our office, or by video call
                on the platform if you teach remotely.
              </p>
            </FormField>
            <UploadField
              label="Sample teaching video"
              accept="video/*"
              kind="video"
              value={sampleVideoUrl}
              onChange={setSampleVideoUrl}
              placeholder="Paste a link (YouTube, Loom…) or upload"
            />
            <UploadField
              label="CV / credentials (PDF)"
              accept="application/pdf"
              kind="document"
              value={cvUrl}
              onChange={setCvUrl}
              placeholder="Paste a link or upload a PDF"
              uploaded={cvFile}
              onUploaded={setCvFile}
            />
            <UploadField
              label="Anything else you'd like to upload? (PDF, optional)"
              accept="application/pdf"
              kind="document"
              value={extraDocumentUrl}
              onChange={setExtraDocumentUrl}
              placeholder="Certificates, a course outline, a track record…"
              uploaded={extraFile}
              onUploaded={setExtraFile}
            />
            <div className="grid gap-x-5 gap-y-6 sm:grid-cols-2">
              <FormField label="Portfolio / work URL" htmlFor={ids.portfolio}>
                <Input
                  id={ids.portfolio}
                  value={portfolioUrl}
                  onChange={(e) => setPortfolioUrl(e.target.value)}
                  placeholder="https://…"
                />
              </FormField>
              <FormField label="LinkedIn" htmlFor={ids.linkedin}>
                <Input
                  id={ids.linkedin}
                  value={linkedin}
                  onChange={(e) => setLinkedin(e.target.value)}
                  placeholder="linkedin.com/in/…"
                />
              </FormField>
              <FormField label="Twitter / X" htmlFor={ids.twitter}>
                <Input
                  id={ids.twitter}
                  value={twitter}
                  onChange={(e) => setTwitter(e.target.value)}
                  placeholder="x.com/…"
                />
              </FormField>
              <FormField label="Website" htmlFor={ids.website}>
                <Input
                  id={ids.website}
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://…"
                />
              </FormField>
            </div>

            {/* Terms of teaching */}
            <label className="flex cursor-pointer items-start gap-3 rounded-[14px] border border-border p-4 transition-colors hover:bg-accent/40">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="text-[13px] leading-[1.625] text-muted-foreground">
                I agree to the {BRAND.name} instructor terms: original content only, 85/15 revenue share,
                refund-window clawbacks, and course quality standards.
              </span>
            </label>
          </>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-6 rounded-[10px] bg-destructive/10 px-3.5 py-2.5 text-[13px] text-destructive">
          {error}
        </p>
      )}

      {/* Nav */}
      <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-6">
        <Button
          type="button"
          variant="ghost"
          className={`${CONTROL_BUTTON} ${step === 0 ? "invisible" : ""}`}
          disabled={step === 0 || submit.isPending}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          <Glyph icon={ArrowLeft01Icon} className="size-4" />
          Back
        </Button>
        <div className="flex min-w-0 items-center gap-4">
          {blocker && (
            <span className="hidden truncate text-[12.5px] text-muted-foreground sm:inline">{blocker}</span>
          )}
          {step < 2 ? (
            <Button
              type="button"
              className="h-11 px-6 text-[14px] md:h-10 disabled:bg-surface-default disabled:text-muted-foreground disabled:opacity-100"
              disabled={!!blocker}
              onClick={() => setStep((s) => s + 1)}
            >
              Continue
              <Glyph icon={ArrowRight01Icon} className="size-4" />
            </Button>
          ) : (
            <Button
              type="button"
              className="h-11 px-6 text-[14px] md:h-10 disabled:bg-surface-default disabled:text-muted-foreground disabled:opacity-100"
              disabled={submit.isPending || !!blocker}
              onClick={() =>
                submit.mutate({
                  headline,
                  expertise,
                  experienceYears,
                  experience,
                  motivation,
                  portfolioUrl: portfolioUrl || undefined,
                  linkedin: linkedin || undefined,
                  twitter: twitter || undefined,
                  website: website || undefined,
                  sampleVideoUrl: sampleVideoUrl || undefined,
                  // 2026-11-12: an uploaded PDF goes as its private key; a pasted link only without one.
                  // cvUrl: cvUrl || undefined,
                  cvUrl: cvFile ? undefined : cvUrl || undefined,
                  cvKey: cvFile?.key,
                  school: school || undefined,
                  teachingTopic,
                  passion: passion || undefined,
                  passionReason,
                  readyToCommit,
                  // extraDocumentUrl: extraDocumentUrl || undefined,
                  extraDocumentUrl: extraFile ? undefined : extraDocumentUrl || undefined,
                  extraDocumentKey: extraFile?.key,
                  termsAccepted,
                  interviewPreference: interviewPreference || undefined,
                })
              }
            >
              {submit.isPending ? "Submitting…" : "Submit application"}
            </Button>
          )}
        </div>
      </div>
      {/* 2026-11-12: the reason sat only beside the CTA from sm up, so a phone got a silent disabled button. */}
      {blocker && (
        <p className="mt-3 text-right text-[12.5px] text-muted-foreground sm:hidden" aria-live="polite">
          {blocker}
        </p>
      )}
    </section>
  )
}

/* ── Page ── */

export default function BecomeInstructorPage() {
  const user = useUser()
  const queryClient = useQueryClient()
  const [withdrawOpen, setWithdrawOpen] = React.useState(false)
  const [reapplying, setReapplying] = React.useState(false)

  const { data: application, isLoading } = useQuery({
    queryKey: queryKeys.myApplication,
    queryFn: () => getMyInstructorApplication(),
    enabled: user.role === "USER",
  })

  const withdraw = useMutation({
    mutationFn: () => withdrawInstructorApplication(),
    onSuccess: () => {
      setWithdrawOpen(false)
      queryClient.invalidateQueries({ queryKey: queryKeys.myApplication })
    },
  })

  const [slotError, setSlotError] = React.useState<string | null>(null)
  const pickSlot = useMutation({
    mutationFn: (slotAt: string) => pickInterviewSlot(application!.id, slotAt),
    onSuccess: (res) => {
      if (!res.success) setSlotError(res.error ?? "Failed to confirm the slot")
      else setSlotError(null)
      queryClient.invalidateQueries({ queryKey: queryKeys.myApplication })
    },
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.myApplication })

  const isInstructor = user.role === "INSTRUCTOR" || user.role === "ADMIN"
  const activeStatuses = ["submitted", "under_review", "interview_scheduled"]
  const isActive = application && activeStatuses.includes(application.status)
  const isRejected = application?.status === "rejected" && !reapplying
  const showForm =
    !isInstructor &&
    !isLoading &&
    (!application ||
      application.status === "withdrawn" ||
      (application.status === "rejected" && reapplying))

  return (
    <>
      <Topbar />
      <div className="mx-auto w-full max-w-2xl space-y-8 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 sm:px-6 md:pb-12 md:pt-10">
        <header className="space-y-3 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-[14px] bg-primary/[0.12] text-primary">
            <Glyph icon={Mortarboard01Icon} className="size-6" />
          </div>
          <h1 className="font-display text-[28px] font-semibold tracking-[-0.02em] text-foreground">
            Apply to be a staff tutor
          </h1>
          <p className="mx-auto max-w-md text-[15px] leading-[1.625] text-muted-foreground">
            This is a job application. The Academy employs only a few tutors to teach its official students, and we
            interview every shortlisted applicant, at our office or online, before we decide.{" "}
            <Link href="/careers" className="font-medium text-foreground underline underline-offset-4">
              About the role
            </Link>
          </p>
          <p className="mx-auto max-w-md text-[13px] leading-[1.625] text-muted-foreground">
            Want to sell your own course instead? That&apos;s a separate sign-up on the{" "}
            <Link href="/sell" className="font-medium text-foreground underline underline-offset-4">
              marketplace
            </Link>
            , and it doesn&apos;t make you an Academy tutor.
          </p>
        </header>

        {isInstructor ? (
          <section className={`${PANEL} space-y-4 p-8 text-center`}>
            <div className="space-y-1.5">
              <p className="text-[15px] font-semibold text-foreground">You already have instructor access</p>
              <p className="text-[14px] text-muted-foreground">
                Head to your instructor portal to create and manage courses.
              </p>
            </div>
            <Button className="h-10 px-5" render={<Link href="/instructor" />}>
              Open Instructor Portal
            </Button>
          </section>
        ) : isLoading ? (
          <Skeleton className="h-96 rounded-[20px]" />
        ) : isActive && application ? (
          <section className={`${PANEL} space-y-6 p-6 sm:p-8`}>
            <StatusTracker status={application.status} demoRequested={application.demoRequested} />
            <div className="rounded-[14px] bg-surface-default px-4 py-3.5">
              <p className="text-[14px] font-medium text-foreground">{application.answers.headline}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Submitted {new Date(application.createdAt).toLocaleDateString("en-US", { dateStyle: "medium" })}
                {" · "}
                {application.status === "submitted"
                  ? "waiting for review"
                  : application.status === "under_review"
                    ? "an admin is reviewing your application"
                    : application.demo
                      ? "teaching demonstration scheduled — see below"
                      : "interview scheduled — see below"}
              </p>
            </div>
            {application.proposedSlots.length > 0 && !application.interview && (
              <div className="space-y-3 rounded-[14px] border border-primary/25 bg-primary/5 p-4">
                <div className="space-y-1">
                  <p className="text-[14px] font-semibold text-foreground">Pick your interview time</p>
                  <p className="text-[13px] text-muted-foreground">
                    Our team proposed {application.proposedSlots.length} time
                    {application.proposedSlots.length === 1 ? "" : "s"} — choose what works for you.
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {application.plannedInterview.mode === "office"
                      ? `In person at our office${application.plannedInterview.location ? `: ${application.plannedInterview.location}` : ""}.`
                      : "By video call on the platform — you join from this page."}
                  </p>
                </div>
                <div className="space-y-2">
                  {application.proposedSlots.map((slot) => (
                    <button
                      key={slot.at}
                      type="button"
                      disabled={pickSlot.isPending}
                      onClick={() => pickSlot.mutate(slot.at)}
                      className="flex h-12 w-full items-center justify-between gap-3 rounded-[12px] border border-border bg-background px-4 text-left transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                    >
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {new Date(slot.at).toLocaleString("en-US", {
                          dateStyle: "full",
                          timeStyle: "short",
                        })}
                      </span>
                      <span className="shrink-0 text-[12px] font-semibold text-primary">
                        {pickSlot.isPending ? "Confirming…" : "Choose"}
                      </span>
                    </button>
                  ))}
                </div>
                {slotError && <p className="text-[13px] text-destructive">{slotError}</p>}
              </div>
            )}
            {application.status === "interview_scheduled" && application.interview?.mode === "office" && (
              <div className="space-y-1 rounded-[14px] border border-primary/25 bg-primary/5 p-4">
                <p className="text-[14px] font-semibold text-foreground">Your interview at our office</p>
                <p className="text-[13px] text-muted-foreground">
                  {new Date(application.interview.scheduledAt).toLocaleString("en-US", {
                    dateStyle: "full",
                    timeStyle: "short",
                  })}
                </p>
                <p className="whitespace-pre-wrap text-[13px] font-medium text-foreground">
                  {application.interview.location}
                </p>
                <p className="text-[12.5px] text-muted-foreground">
                  Please bring a photo ID and arrive a few minutes early.
                </p>
              </div>
            )}
            {application.status === "interview_scheduled" && application.interview?.mode === "online" && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-primary/25 bg-primary/5 p-4">
                <div className="space-y-1">
                  <p className="text-[14px] font-semibold text-foreground">Your interview call</p>
                  <p className="text-[13px] text-muted-foreground">
                    {application.interview.scheduledAt
                      ? new Date(application.interview.scheduledAt).toLocaleString("en-US", {
                          dateStyle: "full",
                          timeStyle: "short",
                        })
                      : "Time to be confirmed"}
                  </p>
                  <p className="text-[12.5px] text-muted-foreground">
                    Join at the scheduled time — you&apos;ll be admitted from the waiting room.
                  </p>
                </div>
                <Button className="h-10 px-5" render={<Link href={application.interview.joinPath} />}>
                  Join interview
                </Button>
              </div>
            )}
            {application.status === "interview_scheduled" && application.demo && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-primary/25 bg-primary/5 p-4">
                <div className="space-y-1">
                  <p className="text-[14px] font-semibold text-foreground">Your teaching demonstration</p>
                  <p className="text-[13px] text-muted-foreground">
                    {application.demo.scheduledAt
                      ? new Date(application.demo.scheduledAt).toLocaleString("en-US", {
                          dateStyle: "full",
                          timeStyle: "short",
                        })
                      : "Time to be confirmed"}
                  </p>
                  <p className="text-[12.5px] text-muted-foreground">
                    Join at the scheduled time — you&apos;ll be admitted from the waiting room.
                  </p>
                </div>
                <Button className="h-10 px-5" render={<Link href={application.demo.joinPath} />}>
                  Join teaching demonstration
                </Button>
              </div>
            )}
            <div className="flex items-center justify-between gap-4 border-t border-border pt-5">
              <p className="text-[13px] text-muted-foreground">We&apos;ll notify you by email and in the app.</p>
              <Button variant="ghost" className="h-9 px-3 text-[13px] text-muted-foreground" onClick={() => setWithdrawOpen(true)}>
                Withdraw
              </Button>
            </div>
          </section>
        ) : isRejected && application ? (
          <section className={`${PANEL} space-y-4 p-8 text-center`}>
            <p className="text-[15px] font-semibold text-foreground">Your application wasn&apos;t approved</p>
            {application.decisionNote && (
              <p className="mx-auto max-w-sm border-l-2 border-border pl-3 text-left text-[14px] text-muted-foreground">
                {application.decisionNote}
              </p>
            )}
            {HIRING_OPEN ? (
              <>
                <p className="text-[14px] text-muted-foreground">You&apos;re welcome to apply again with more detail.</p>
                <Button variant="outline" className="h-10 px-5" onClick={() => setReapplying(true)}>
                  Apply again
                </Button>
              </>
            ) : (
              <p className="text-[14px] text-muted-foreground">
                We aren&apos;t hiring right now. You&apos;re welcome to apply when the next vacancy opens.
              </p>
            )}
          </section>
        ) : showForm && HIRING_OPEN ? (
          <ApplicationForm onSubmitted={refresh} />
        ) : showForm ? (
          <section className={`${PANEL} space-y-4 p-8 text-center`}>
            <div className="space-y-1.5">
              <p className="text-[15px] font-semibold text-foreground">We aren&apos;t hiring staff tutors right now</p>
              <p className="text-[14px] text-muted-foreground">
                We hire only a few tutors at a time. When a vacancy opens, it&apos;s posted on our careers page.
              </p>
            </div>
            <Button variant="outline" className="h-10 px-5" render={<Link href="/careers" />}>
              Careers
            </Button>
          </section>
        ) : null}

        {/* How it works — hidden while hiring is closed, unless an application is still moving. */}
        {!isInstructor && (HIRING_OPEN || isActive) && (
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {APPLICATION_STEPS.map((item, i) => (
              <li key={item.title} className={`${PANEL} p-5`}>
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-primary">
                  Step {i + 1}
                </span>
                <p className="mt-2 text-[15px] font-semibold text-foreground">{item.title}</p>
                <p className="mt-1 text-[13px] leading-[1.625] text-muted-foreground">{item.body}</p>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Withdraw confirm */}
      <Dialog open={withdrawOpen} onOpenChange={setWithdrawOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Withdraw your application?</DialogTitle>
            <DialogDescription>Your application will be closed. You can apply again any time.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWithdrawOpen(false)}>
              Keep it
            </Button>
            <Button variant="destructive" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>
              {withdraw.isPending ? "Withdrawing…" : "Withdraw"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
