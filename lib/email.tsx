import * as React from "react"
import { Resend } from "resend"
import {
  Html,
  Head,
  Body,
  Container,
  Section,
  Text,
  Button,
  Img,
  Link,
  Hr,
  Preview,
  Row,
  Column,
} from "@react-email/components"
import { APP_URL, appUrl } from "@/lib/app-url"
import { BRAND } from "@/lib/brand"
import { recordEvent } from "@/lib/events"

const resend = new Resend(process.env.RESEND_API_KEY)

// Every email in this file goes out through this one call, so a failed send
// reaches the event log here even where the sender itself logs nothing.
const rawSend = resend.emails.send.bind(resend.emails)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
// Resend refuses more than 10 requests a second, and a class email goes to every
// student at once: sends leave 125 ms apart, and a refused one is tried again.
// shortcut: the spacing is per server process, the retry covers a second process; use Resend's batch API if lists reach the thousands.
const SEND_GAP_MS = 125
let nextSendAt = 0
// Placeholder (mobile sign-up), blank or malformed addresses never reach Resend: they bounce and use up the rate budget.
const MAILABLE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
function mailable(to: unknown) {
  return ([] as unknown[])
    .concat(to)
    .every((addr) => typeof addr === "string" && MAILABLE.test(addr) && !addr.toLowerCase().endsWith("@users.noemail"))
}

resend.emails.send = (async (...args: Parameters<typeof rawSend>) => {
  // Returned like a Resend refusal (not thrown), so every caller handles it the way it handles any failed send.
  if (!mailable(args[0]?.to)) {
    return { data: null, error: { name: "validation_error", message: "No mailable recipient", statusCode: 422 } } as unknown as Awaited<ReturnType<typeof rawSend>>
  }
  let result = await spacedSend(args)
  for (let attempt = 1; attempt <= 3 && result.error?.name === "rate_limit_exceeded"; attempt++) {
    await sleep(1000 * attempt)
    result = await spacedSend(args)
  }
  if (result.error) {
    void recordEvent({
      level: "error",
      area: "email",
      event: "email.send_failed",
      message: `${result.error.name}: ${String(args[0]?.subject ?? "(no subject)")}`,
      meta: { to: args[0]?.to },
    })
  }
  return result
}) as typeof resend.emails.send

async function spacedSend(args: Parameters<typeof rawSend>) {
  const at = Math.max(Date.now(), nextSendAt)
  nextSendAt = at + SEND_GAP_MS
  await sleep(at - Date.now())
  return rawSend(...args)
}

const FROM_EMAIL = process.env.EMAIL_FROM || BRAND.fromEmail

const UTC_PARTS = {
  year: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
} as const satisfies Intl.DateTimeFormatOptions

/**
 * A class or interview time rendered on the server (UTC in Docker) — so it names
 * its zone: "Sep 14, 2026, 1:00 PM UTC" (medium) or "Monday, September 14, 2026
 * at 1:00 PM UTC" (full). Built from parts like `formatLaunch`, because
 * `dateStyle`/`timeStyle` throw when combined with `timeZoneName`.
 */
export function formatUtcDateTime(when: string | Date, style: "medium" | "full" = "medium"): string {
  // 2026-11-12: printed in Lagos time, as interview notices are (applications.ts lagosWhen):
  // learners and tutors are in Lagos, and a UTC time read an hour early. Lagos has no DST.
  // return new Date(when).toLocaleString(
  //   "en-US",
  //   style === "full" ? { ...UTC_PARTS, weekday: "long", month: "long" } : { ...UTC_PARTS, month: "short" }
  // )
  const { timeZoneName: _utcLabel, ...parts } = { ...UTC_PARTS, timeZone: "Africa/Lagos" }
  void _utcLabel
  return `${new Date(when).toLocaleString(
    "en-US",
    style === "full" ? { ...parts, weekday: "long", month: "long" } : { ...parts, month: "short" }
  )} (Lagos time)`
}

export type MeetingEmailData = {
  meetingTitle: string
  hostName: string
  hostAvatarUrl?: string
  meetingLink: string
  courseName?: string
  courseThumbnailUrl?: string
  scheduledAt?: string
}

/* ─── Shared Styles ───
   Email HTML can't read CSS variables, so the brand values are inlined as
   literals: stone #0C0A09 (the Academy's dark ground, the header band) ·
   ink #1C1917 · body text #44403C · muted #78716C · hairline #E7E5E4 ·
   page #F5F3F0 · gold #EAB308 on ink (the one button) · success #047857.
   2026-12-14 (Owen: "match the brand"): every email opens with the lockup on
   stone, reads left-aligned at 15px, and closes with the brand promise. */

const base = {
  fontFamily: "'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
}

const body: React.CSSProperties = {
  backgroundColor: "#F5F3F0",
  margin: 0,
  padding: "32px 12px",
}

const card: React.CSSProperties = {
  backgroundColor: "#ffffff",
  borderRadius: "16px",
  maxWidth: "560px",
  margin: "0 auto",
  overflow: "hidden",
  border: "1px solid #E7E5E4",
}

const contentPad: React.CSSProperties = {
  padding: "36px 36px 32px",
  textAlign: "left" as const,
}

const heading: React.CSSProperties = {
  fontFamily: base.fontFamily,
  fontSize: "26px",
  fontWeight: 700,
  color: "#1C1917",
  margin: "0 0 14px",
  lineHeight: "1.25",
  letterSpacing: "-0.3px",
}

const sub: React.CSSProperties = {
  fontSize: "15px",
  wordBreak: "break-word" as const, // a long link must wrap on a phone
  color: "#44403C",
  margin: "0 0 14px",
  lineHeight: "1.6",
}

const muted: React.CSSProperties = {
  fontSize: "13px",
  color: "#78716C",
  margin: "0 0 12px",
  lineHeight: "1.5",
}

const cta: React.CSSProperties = {
  display: "inline-block",
  backgroundColor: "#EAB308", // brand/primary
  color: "#1C1917", // brand/on-primary
  borderRadius: "10px",
  padding: "14px 30px",
  fontWeight: 700,
  fontSize: "15px",
  textDecoration: "none",
}

const linkSmall: React.CSSProperties = {
  fontSize: "12px",
  color: "#A8A29E",
  textDecoration: "underline",
  wordBreak: "break-all" as const,
}

const footer: React.CSSProperties = {
  textAlign: "center" as const,
  padding: "24px 12px 8px",
}

const footerText: React.CSSProperties = {
  fontSize: "12px",
  color: "#78716C",
  margin: "0 0 4px",
  lineHeight: "1.5",
}

/* ─── Brand frame: the lockup on stone, and the closing lines ─── */

// Always the production origin: an inbox can't load an image from localhost.
const MARK_URL = "https://academy.worldstreetgold.com/brand/wsa-mark.png"

/** Links inside a paragraph read in the brand's deep gold, not the default blue. */
function BrandHead() {
  return (
    <Head>
      <meta name="color-scheme" content="light" />
      {/* Manrope loads where the inbox allows web fonts (Apple Mail); the rest fall back to the system sans. */}
      <style>
        {"@import url('https://fonts.googleapis.com/css2?family=Manrope:wght@500;700;800&display=swap');" +
          "p a { color: #A16207 !important; }" +
          "@media (max-width: 480px) { .frame-title { font-size: 27px !important; line-height: 31px !important; } }"}
      </style>
    </Head>
  )
}

function BrandHeader() {
  return (
    <Section style={{ backgroundColor: "#0C0A09", padding: "22px 36px" }}>
      <table cellPadding={0} cellSpacing={0} role="presentation">
        <tr>
          <td style={{ verticalAlign: "middle", paddingRight: "12px" }}>
            <Img src={MARK_URL} alt="" width={38} height={22} style={{ display: "block" }} />
          </td>
          <td style={{ verticalAlign: "middle" }}>
            <Text style={{ margin: 0, fontSize: "17px", lineHeight: "20px", fontWeight: 700, color: "#ffffff" }}>
              {BRAND.wordmark}
            </Text>
            <Text
              style={{
                margin: 0,
                fontSize: "10px",
                lineHeight: "14px",
                fontWeight: 700,
                letterSpacing: "1.8px",
                textTransform: "uppercase" as const,
                color: "#EAB308",
              }}
            >
              {BRAND.eyebrow}
            </Text>
          </td>
        </tr>
      </table>
    </Section>
  )
}

function BrandFooter() {
  return (
    <>
      <Text style={{ ...footerText, fontWeight: 700, color: "#44403C" }}>{BRAND.name}</Text>
      <Text style={footerText}>{BRAND.promise}</Text>
      <Text style={footerText}>
        Need help? <Link href={`mailto:${BRAND.supportEmail}`} style={{ color: "#78716C", textDecoration: "underline" }}>{BRAND.supportEmail}</Link>
      </Text>
    </>
  )
}

/**
 * The facts a learner looks for first (program, plan, the email to sign in
 * with), in one panel. 2026-12-15 (Owen: "further improve the templates").
 */
const HAIRLINE = "1px solid #E7E5E4"

/** The small capital label that names a block: one voice for Facts, Steps and the portal list. */
const label: React.CSSProperties = {
  margin: 0,
  fontSize: "11px",
  lineHeight: "16px",
  fontWeight: 700,
  letterSpacing: "1.4px",
  textTransform: "uppercase" as const,
  color: "#78716C",
}

function Facts({ rows }: { rows: readonly (readonly [string, React.ReactNode])[] }) {
  return (
    <table cellPadding={0} cellSpacing={0} role="presentation" width="100%" style={{ margin: "0 0 32px", borderTop: HAIRLINE }}>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <td width={116} style={{ padding: "13px 12px 13px 0", borderBottom: HAIRLINE, verticalAlign: "top" }}>
              <Text style={{ ...label, lineHeight: "22px" }}>{name}</Text>
            </td>
            <td style={{ padding: "13px 0", borderBottom: HAIRLINE, verticalAlign: "top" }}>
              <Text style={{ margin: 0, fontSize: "15px", lineHeight: "22px", fontWeight: 700, color: "#1C1917", wordBreak: "break-word" as const }}>
                {value}
              </Text>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** What to do next, in order: a large gold numeral, then one plain sentence. */
function Steps({ items }: { items: readonly React.ReactNode[] }) {
  return (
    <table cellPadding={0} cellSpacing={0} role="presentation" width="100%" style={{ margin: "0 0 8px" }}>
      <tbody>
        {items.map((item, i) => (
          <tr key={i}>
            <td width={44} style={{ verticalAlign: "top", padding: "14px 0", borderBottom: HAIRLINE }}>
              <Text style={{ margin: 0, fontSize: "24px", lineHeight: "24px", fontWeight: 800, letterSpacing: "-0.5px", color: "#CA8A04" }}>
                {i + 1}
              </Text>
            </td>
            <td style={{ verticalAlign: "top", padding: "14px 0", borderBottom: HAIRLINE }}>
              <Text style={{ ...sub, margin: 0, color: "#292524" }}>{item}</Text>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const stepsTitle: React.CSSProperties = { ...label, margin: "0 0 10px" }

/* ─── Frame (2026-12-15, Owen: "still looks like AI slop") ───
   The learner emails: the message is the headline, set large on stone with the
   lockup above it; the facts and steps follow on white under small capital
   labels and hairlines; one gold button. No photo (Owen, 16 Dec). Tutor and
   admin emails still use BrandHeader until this look is approved. */

function Frame({
  preview,
  eyebrow,
  title,
  lead,
  children,
  ctaLabel,
  ctaUrl,
}: {
  preview: string
  eyebrow?: string
  title: string
  lead?: React.ReactNode
  children?: React.ReactNode
  ctaLabel: string
  ctaUrl: string
}) {
  return (
    <Html style={base} lang="en">
      <BrandHead />
      <Preview>{preview}</Preview>
      <Body style={body}>
        <Container style={{ ...card, maxWidth: "600px", borderRadius: "20px", border: "none" }}>
          <table cellPadding={0} cellSpacing={0} role="presentation" width="100%" style={{ backgroundColor: "#0C0A09" }}>
            <tbody>
              <tr>
                <td style={{ padding: "28px 32px 0" }}>
                  <table cellPadding={0} cellSpacing={0} role="presentation">
                    <tbody>
                      <tr>
                        <td style={{ verticalAlign: "middle", paddingRight: "10px" }}>
                          <Img src={MARK_URL} alt="" width={31} height={18} style={{ display: "block" }} />
                        </td>
                        <td style={{ verticalAlign: "middle" }}>
                          <Text style={{ margin: 0, fontSize: "14px", lineHeight: "18px", fontWeight: 700, color: "#ffffff" }}>
                            {BRAND.wordmark} <span style={{ color: "#A8A29E", fontWeight: 500 }}>{BRAND.eyebrow}</span>
                          </Text>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>
              <tr>
                <td style={{ padding: "44px 32px 40px", verticalAlign: "bottom" }}>
                  {eyebrow ? (
                    <Text style={{ ...label, color: "#EAB308", margin: "0 0 12px" }}>{eyebrow}</Text>
                  ) : null}
                  <Text
                    className="frame-title"
                    style={{ margin: 0, fontSize: "34px", lineHeight: "38px", fontWeight: 800, letterSpacing: "-0.9px", color: "#ffffff" }}
                  >
                    {title}
                  </Text>
                  {lead ? (
                    <Text style={{ margin: "14px 0 0", fontSize: "15px", lineHeight: "23px", color: "#D6D3D1" }}>{lead}</Text>
                  ) : null}
                </td>
              </tr>
            </tbody>
          </table>

          <Section style={{ padding: "32px 32px 36px", textAlign: "left" as const }}>
            {children}
            <Section style={{ marginTop: "28px" }}>
              <Button href={ctaUrl} style={{ ...cta, padding: "16px 34px", fontSize: "16px" }}>
                {ctaLabel}
              </Button>
            </Section>
            <Text style={{ ...muted, fontSize: "12px", margin: "18px 0 0" }}>
              If the button does not open, copy this link into your browser:
              <br />
              <Link href={ctaUrl} style={{ ...linkSmall, color: "#78716C" }}>
                {ctaUrl}
              </Link>
            </Text>
          </Section>
        </Container>

        <Section style={footer}>
          <Text style={{ ...label, color: "#A16207", margin: "0 0 8px" }}>{BRAND.promise}</Text>
          <Text style={footerText}>{BRAND.name}</Text>
          <Text style={footerText}>
            Need help? Write to{" "}
            <Link href={`mailto:${BRAND.supportEmail}`} style={{ color: "#78716C", textDecoration: "underline" }}>
              {BRAND.supportEmail}
            </Link>
          </Text>
        </Section>
      </Body>
    </Html>
  )
}

/* ─── Avatar Components ─── */

function AvatarCircle({ src, initial, offset }: { src?: string; initial: string; offset?: boolean }) {
  const size = 50
  const base: React.CSSProperties = {
    width: `${size}px`,
    height: `${size}px`,
    borderRadius: "50%",
    border: "3px solid #ffffff",
    ...(offset ? { marginLeft: "-12px" } : {}),
  }

  if (src) {
    return (
      <Img
        src={src}
        alt={initial}
        width={size}
        height={size}
        style={{ ...base, objectFit: "cover" }}
      />
    )
  }

  return (
    <div
      style={{
        ...base,
        backgroundColor: offset ? "#F5F4F3" : "#E9E7E5",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: "18px",
        fontWeight: 700,
        color: offset ? "#8A8177" : "#837A72",
      }}
    >
      {initial}
    </div>
  )
}

function AvatarStack({
  hostAvatar,
  hostName,
  inviteeName,
  inviteeAvatar,
}: {
  hostAvatar?: string
  hostName?: string
  inviteeName?: string
  inviteeAvatar?: string
}) {
  const hostInitial = hostName?.[0]?.toUpperCase() || "H"
  const inviteeInitial = inviteeName?.[0]?.toUpperCase() || "Y"

  return (
    <Row style={{ marginBottom: "20px" }}>
      <Column align="left">
        <table cellPadding={0} cellSpacing={0}>
          <tr>
            <td>
              <AvatarCircle src={hostAvatar} initial={hostInitial} />
            </td>
            <td>
              <AvatarCircle src={inviteeAvatar} initial={inviteeInitial} offset />
            </td>
          </tr>
        </table>
      </Column>
    </Row>
  )
}

/* ─── Notification Email (student gets notified about a meeting) ─── */

function MeetingNotificationEmail({ data }: { data: MeetingEmailData }) {
  const isScheduled = !!data.scheduledAt
  const previewText = isScheduled
    ? `${data.hostName} scheduled ${data.meetingTitle}`
    : `${data.hostName} is live — join now`

  return (
    <Html style={base}>
      <BrandHead />
      <Preview>{previewText}</Preview>
      <Body style={body}>
        <Container style={card}>
          <BrandHeader />
          {/* Course thumbnail banner */}
          {data.courseThumbnailUrl && (
            <Section style={{ padding: 0 }}>
              <Img
                src={data.courseThumbnailUrl}
                alt={data.courseName || data.meetingTitle}
                width="460"
                style={{ width: "100%", display: "block", objectFit: "cover", maxHeight: "180px" }}
              />
            </Section>
          )}

          <Section style={contentPad}>
            <AvatarStack hostAvatar={data.hostAvatarUrl} hostName={data.hostName} />

            <Text style={heading}>{data.meetingTitle}</Text>
            <Text style={sub}>Hosted by {data.hostName}</Text>

            {data.courseName && <Text style={muted}>{data.courseName}</Text>}

            {data.scheduledAt ? (
              <Text style={{ ...muted, color: "#837A72" }}>
                Scheduled for {formatUtcDateTime(data.scheduledAt)}
              </Text>
            ) : (
              <Text style={{ ...muted, color: "#047857", fontWeight: 500 }}>
                Happening right now
              </Text>
            )}

            <Section style={{ marginTop: "28px" }}>
              <Button href={data.meetingLink} style={cta}>
                {isScheduled ? "View Details" : "Join Meeting"}
              </Button>
            </Section>

            <Hr style={{ borderColor: "#E9E7E5", margin: "24px 0 16px" }} />

            <Link href={data.meetingLink} style={linkSmall}>
              {data.meetingLink}
            </Link>
          </Section>
        </Container>

        <Section style={footer}>
          <BrandFooter />
        </Section>
      </Body>
    </Html>
  )
}

/* ─── Invite Email (direct invite by host) ─── */

function MeetingInviteEmail({
  data,
}: {
  data: MeetingEmailData & { inviteeName?: string; inviteeAvatarUrl?: string }
}) {
  return (
    <Html style={base}>
      <BrandHead />
      <Preview>{data.hostName} invited you to {data.meetingTitle}</Preview>
      <Body style={body}>
        <Container style={card}>
          <BrandHeader />
          <Section style={contentPad}>
            <AvatarStack
              hostAvatar={data.hostAvatarUrl}
              hostName={data.hostName}
              inviteeName={data.inviteeName}
              inviteeAvatar={data.inviteeAvatarUrl}
            />

            <Text style={heading}>{data.meetingTitle}</Text>
            <Text style={sub}>
              {data.inviteeName ? `${data.inviteeName}, you` : "You"}&apos;ve been invited by{" "}
              {data.hostName}
            </Text>

            {data.courseName && <Text style={muted}>{data.courseName}</Text>}

            <Section style={{ marginTop: "28px" }}>
              <Button href={data.meetingLink} style={cta}>
                Join Meeting
              </Button>
            </Section>

            <Hr style={{ borderColor: "#E9E7E5", margin: "24px 0 16px" }} />

            <Link href={data.meetingLink} style={linkSmall}>
              {data.meetingLink}
            </Link>
          </Section>
        </Container>

        <Section style={footer}>
          <BrandFooter />
        </Section>
      </Body>
    </Html>
  )
}

/* ─── Instructor Application Emails ─── */

export type ApplicationEmailData = {
  applicantName: string
  applicantAvatarUrl?: string
  /** Where the applicant can track their application. */
  statusUrl: string
  /** Only for decision emails. */
  decision?: "approved" | "rejected"
  decisionNote?: string
}

function ApplicationReceivedEmail({ data }: { data: ApplicationEmailData }) {
  return (
    <Html style={base}>
      <BrandHead />
      <Preview>We received your instructor application</Preview>
      <Body style={body}>
        <Container style={card}>
          <BrandHeader />
          <Section style={contentPad}>
            <AvatarStack
              hostAvatar={data.applicantAvatarUrl}
              hostName={data.applicantName}
            />
            <Text style={heading}>Application received</Text>
            <Text style={sub}>
              Thanks {data.applicantName} — your instructor application is in.
              Our team reviews every application and may invite you to a short
              interview call. You&apos;ll hear from us soon.
            </Text>

            <Section style={{ marginTop: "28px" }}>
              <Button href={data.statusUrl} style={cta}>
                Track your application
              </Button>
            </Section>

            <Hr style={{ borderColor: "#E9E7E5", margin: "24px 0 16px" }} />

            <Link href={data.statusUrl} style={linkSmall}>
              {data.statusUrl}
            </Link>
          </Section>
        </Container>

        <Section style={footer}>
          <BrandFooter />
        </Section>
      </Body>
    </Html>
  )
}

function ApplicationDecisionEmail({ data }: { data: ApplicationEmailData }) {
  const approved = data.decision === "approved"
  return (
    <Html style={base}>
      <BrandHead />
      <Preview>
        {approved
          ? "You're approved — welcome to the instructor team!"
          : "An update on your instructor application"}
      </Preview>
      <Body style={body}>
        <Container style={card}>
          <BrandHeader />
          <Section style={contentPad}>
            <AvatarStack
              hostAvatar={data.applicantAvatarUrl}
              hostName={data.applicantName}
            />
            <Text style={heading}>
              {approved ? "Welcome aboard" : "Application update"}
            </Text>
            <Text style={sub}>
              {approved
                ? `Congratulations ${data.applicantName} — your instructor application was approved. Your instructor portal is ready: create your first course whenever you like.`
                : `Hi ${data.applicantName} — after review, we weren't able to approve your instructor application this time. You're welcome to apply again in the future.`}
            </Text>

            {data.decisionNote && (
              <Text style={{ ...muted, color: "#837A72", marginTop: "10px" }}>
                “{data.decisionNote}”
              </Text>
            )}

            <Section style={{ marginTop: "28px" }}>
              <Button href={data.statusUrl} style={cta}>
                {approved ? "Open Instructor Portal" : "View details"}
              </Button>
            </Section>

            <Hr style={{ borderColor: "#E9E7E5", margin: "24px 0 16px" }} />

            <Link href={data.statusUrl} style={linkSmall}>
              {data.statusUrl}
            </Link>
          </Section>
        </Container>

        <Section style={footer}>
          <BrandFooter />
        </Section>
      </Body>
    </Html>
  )
}

/* ─── Interview Invite Email ─── */

export type InterviewEmailData = {
  applicantName: string
  applicantAvatarUrl?: string
  hostName: string
  hostAvatarUrl?: string
  scheduledAt: string
  joinUrl: string
}

function InterviewInviteEmail({ data }: { data: InterviewEmailData }) {
  // Server-local time is UTC in Docker, so an unlabelled hour read an hour early in Lagos.
  const when = formatUtcDateTime(data.scheduledAt, "full")
  return (
    <Html style={base}>
      <BrandHead />
      <Preview>Your instructor interview is scheduled</Preview>
      <Body style={body}>
        <Container style={card}>
          <BrandHeader />
          <Section style={contentPad}>
            <AvatarStack
              hostAvatar={data.hostAvatarUrl}
              hostName={data.hostName}
              inviteeName={data.applicantName}
              inviteeAvatar={data.applicantAvatarUrl}
            />
            <Text style={heading}>Interview scheduled</Text>
            <Text style={sub}>
              {data.applicantName}, the next step of your instructor application is a short
              video call with {data.hostName}.
            </Text>
            <Text style={{ ...muted, color: "#047857", fontWeight: 500, marginTop: "10px" }}>
              {when}
            </Text>
            <Text style={muted}>
              Join from this link at the scheduled time — you&apos;ll be admitted from the
              waiting room.
            </Text>

            <Section style={{ marginTop: "28px" }}>
              <Button href={data.joinUrl} style={cta}>
                Join Interview
              </Button>
            </Section>

            <Hr style={{ borderColor: "#E9E7E5", margin: "24px 0 16px" }} />

            <Link href={data.joinUrl} style={linkSmall}>
              {data.joinUrl}
            </Link>
          </Section>
        </Container>

        <Section style={footer}>
          <BrandFooter />
        </Section>
      </Body>
    </Html>
  )
}

/* ─── Pipeline Emails (Phase 7) ─── */

function SimplePipelineEmail({
  preview,
  title,
  bodyText,
  ctaLabel,
  ctaUrl,
  avatarUrl,
  avatarName,
  extra,
}: {
  preview: string
  title: string
  bodyText: string
  ctaLabel: string
  ctaUrl: string
  avatarUrl?: string
  avatarName?: string
  extra?: React.ReactNode
}) {
  return (
    <Html style={base}>
      <BrandHead />
      <Preview>{preview}</Preview>
      <Body style={body}>
        <Container style={card}>
          <BrandHeader />
          <Section style={contentPad}>
            <AvatarStack hostAvatar={avatarUrl} hostName={avatarName} />
            <Text style={heading}>{title}</Text>
            <Text style={sub}>{bodyText}</Text>
            {extra}
            <Section style={{ marginTop: "28px" }}>
              <Button href={ctaUrl} style={cta}>
                {ctaLabel}
              </Button>
            </Section>
            <Hr style={{ borderColor: "#E9E7E5", margin: "24px 0 16px" }} />
            <Link href={ctaUrl} style={linkSmall}>
              {ctaUrl}
            </Link>
          </Section>
        </Container>
        <Section style={footer}>
          <BrandFooter />
        </Section>
      </Body>
    </Html>
  )
}

/** New-application alert to admins. */
export async function sendNewApplicationAdminEmail(
  to: string,
  data: { applicantName: string; applicantAvatarUrl?: string; headline: string; reviewUrl: string }
) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: `New instructor application — ${data.applicantName}`,
      react: React.createElement(SimplePipelineEmail, {
        preview: `${data.applicantName} applied to teach`,
        title: "New instructor application",
        bodyText: `${data.applicantName} applied: “${data.headline}”`,
        ctaLabel: "Review application",
        ctaUrl: data.reviewUrl,
        avatarUrl: data.applicantAvatarUrl,
        avatarName: data.applicantName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Admin new-application error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** "Your application is now under review." */
export async function sendUnderReviewEmail(
  to: string,
  data: { applicantName: string; applicantAvatarUrl?: string; statusUrl: string }
) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: "Your instructor application is under review",
      react: React.createElement(SimplePipelineEmail, {
        preview: "A reviewer picked up your application",
        title: "Application under review",
        bodyText: `${data.applicantName}, a member of our team is now reviewing your instructor application. Next step is usually a short interview call — watch your inbox.`,
        ctaLabel: "Track your application",
        ctaUrl: data.statusUrl,
        avatarUrl: data.applicantAvatarUrl,
        avatarName: data.applicantName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Under-review error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** Interview slots proposed — applicant picks one. */
export async function sendSlotsProposedEmail(
  to: string,
  data: {
    applicantName: string
    applicantAvatarUrl?: string
    hostName: string
    slots: string[]
    pickUrl: string
  }
) {
  const slotList = React.createElement(
    Section,
    { style: { marginTop: "14px" } },
    ...data.slots.map((iso, i) =>
      React.createElement(
        Text,
        { key: i, style: { ...muted, color: "#047857", fontWeight: 500, margin: "2px 0" } },
        formatUtcDateTime(iso, "full")
      )
    )
  )
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: "Pick a time for your instructor interview",
      react: React.createElement(SimplePipelineEmail, {
        preview: `${data.hostName} proposed interview times`,
        title: "Pick your interview time",
        bodyText: `${data.applicantName}, ${data.hostName} proposed ${data.slots.length} time${data.slots.length === 1 ? "" : "s"} for your interview call. Choose whichever works best:`,
        ctaLabel: "Choose a slot",
        ctaUrl: data.pickUrl,
        avatarUrl: data.applicantAvatarUrl,
        avatarName: data.applicantName,
        extra: slotList,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Slots-proposed error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** T-24h / T-1h interview reminder (sent by the cron route). */
export async function sendInterviewReminderEmail(
  to: string,
  data: {
    recipientName: string
    counterpartName: string
    scheduledAt: string
    joinUrl: string
    window: "24h" | "1h"
    /** What the room is for; defaults to the interview. */
    what?: "interview" | "teaching demonstration"
  }
) {
  const when = formatUtcDateTime(data.scheduledAt, "full")
  const what = data.what ?? "interview"
  const What = what.charAt(0).toUpperCase() + what.slice(1)
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject:
        data.window === "1h"
          ? `Your ${what} starts soon`
          : `Reminder: your ${what} is coming up`,
      react: React.createElement(SimplePipelineEmail, {
        preview: `${What} with ${data.counterpartName} — ${when}`,
        title: data.window === "1h" ? "Starting soon" : `${What} coming up`,
        bodyText: `${data.recipientName}, your ${what} with ${data.counterpartName} is scheduled for ${when}. Join a couple of minutes early — you'll be admitted from the waiting room.`,
        ctaLabel: `Open ${what} room`,
        ctaUrl: data.joinUrl,
        avatarName: data.recipientName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Interview reminder error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** T-24h / T-1h course class reminder (sent by the cron route) — class wording for the host and students. */
export async function sendClassReminderEmail(
  to: string,
  data: {
    recipientName: string
    classTitle: string
    courseTitle: string | null
    hostName: string
    /** The recipient is the instructor running the class. */
    isHost: boolean
    scheduledAt: string
    joinUrl: string
    window: "24h" | "1h"
  }
) {
  const when = formatUtcDateTime(data.scheduledAt, "full")
  const what = data.courseTitle ? `${data.classTitle} (${data.courseTitle})` : data.classTitle
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject:
        data.window === "1h"
          ? "Your class starts soon"
          : "Reminder: your class is coming up",
      react: React.createElement(SimplePipelineEmail, {
        preview: `${data.classTitle} — ${when}`,
        title: data.window === "1h" ? "Class starting soon" : "Class coming up",
        bodyText: data.isHost
          ? `${data.recipientName}, you're hosting ${what}, scheduled for ${when}. Open it from Meetings to start the class — students can join once you're in.`
          : `${data.recipientName}, ${what} with ${data.hostName} is scheduled for ${when}. You can join as soon as your instructor starts the class.`,
        ctaLabel: data.isHost ? "Open class" : "View class",
        ctaUrl: data.joinUrl,
        avatarName: data.recipientName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Class reminder error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Executive mentorship mail — request, confirmation, decline/cancellation and
 * T-24h/T-1h reminders. The caller composes the copy (times via
 * formatUtcDateTime, which names its zone).
 */
export async function sendMentorshipEmail(
  to: string,
  data: {
    subject: string
    title: string
    bodyText: string
    ctaLabel: string
    ctaUrl: string
    recipientName?: string
  }
) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: data.subject,
      react: React.createElement(SimplePipelineEmail, {
        preview: data.title,
        title: data.title,
        bodyText: data.bodyText,
        ctaLabel: data.ctaLabel,
        ctaUrl: data.ctaUrl,
        avatarName: data.recipientName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Mentorship email error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/* ─── Send Functions ─── */

/**
 * Send a meeting notification email to a student
 */
export async function sendMeetingNotificationEmail(
  to: string,
  data: MeetingEmailData
) {
  const isScheduled = !!data.scheduledAt
  const subject = isScheduled
    ? `${data.meetingTitle} — Scheduled by ${data.hostName}`
    : `${data.meetingTitle} — ${data.hostName} is live`

  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      react: React.createElement(MeetingNotificationEmail, { data }),
    })
    if (error) {
      console.error("[Email] Failed to send:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Send error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Send the "we received your instructor application" confirmation.
 */
export async function sendApplicationReceivedEmail(to: string, data: ApplicationEmailData) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: "We received your instructor application",
      react: React.createElement(ApplicationReceivedEmail, { data }),
    })
    if (error) {
      console.error("[Email] Application received failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Application received error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Send the instructor-interview invitation (scheduled interview call).
 * Pass `ics` to attach a calendar file.
 */
export async function sendInterviewInviteEmail(to: string, data: InterviewEmailData, ics?: string) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: "Your instructor interview is scheduled",
      react: React.createElement(InterviewInviteEmail, { data }),
      ...(ics
        ? {
            attachments: [
              { filename: "interview.ics", content: Buffer.from(ics).toString("base64") },
            ],
          }
        : {}),
    })
    if (error) {
      console.error("[Email] Interview invite failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Interview invite error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Send the teaching-demonstration invitation (a second room after the interview).
 * Pass `ics` to attach a calendar file.
 */
export async function sendTeachingDemoInviteEmail(to: string, data: InterviewEmailData, ics?: string) {
  const when = formatUtcDateTime(data.scheduledAt, "full")
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: "Your teaching demonstration is scheduled",
      react: React.createElement(SimplePipelineEmail, {
        preview: "Your teaching demonstration is scheduled",
        title: "Teaching demonstration scheduled",
        bodyText: `${data.applicantName}, the next step of your instructor application is a teaching demonstration with ${data.hostName} on ${when}. Join from this link at the scheduled time — you'll be admitted from the waiting room.`,
        ctaLabel: "Join teaching demonstration",
        ctaUrl: data.joinUrl,
        avatarUrl: data.applicantAvatarUrl,
        avatarName: data.applicantName,
      }),
      ...(ics
        ? {
            attachments: [
              { filename: "teaching-demonstration.ics", content: Buffer.from(ics).toString("base64") },
            ],
          }
        : {}),
    })
    if (error) {
      console.error("[Email] Teaching demonstration invite failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Teaching demonstration invite error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Send the invitation to an in-person staff tutor interview at the office
 * (owner, 2026-11-05). There is no room to join, so the email carries the
 * address and links to the applicant's status page. Pass `ics` to attach a
 * calendar file.
 */
export async function sendOfficeInterviewInviteEmail(
  to: string,
  data: Omit<InterviewEmailData, "joinUrl"> & { location: string; statusUrl: string },
  ics?: string
) {
  const when = formatUtcDateTime(data.scheduledAt, "full")
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: "Your staff tutor interview is scheduled",
      react: React.createElement(SimplePipelineEmail, {
        preview: "Your interview at our office is scheduled",
        title: "Interview at our office",
        bodyText: `${data.applicantName}, ${data.hostName} will interview you in person on ${when}, at: ${data.location}. Please bring a photo ID and arrive a few minutes early.`,
        ctaLabel: "View your application",
        ctaUrl: data.statusUrl,
        avatarUrl: data.applicantAvatarUrl,
        avatarName: data.applicantName,
      }),
      ...(ics
        ? { attachments: [{ filename: "interview.ics", content: Buffer.from(ics).toString("base64") }] }
        : {}),
    })
    if (error) {
      console.error("[Email] Office interview invite failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Office interview invite error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Send the instructor application decision (approved / rejected).
 */
export async function sendApplicationDecisionEmail(to: string, data: ApplicationEmailData) {
  const subject =
    data.decision === "approved"
      ? "You're approved — welcome to the WorldStreet instructor team"
      : "An update on your instructor application"
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      react: React.createElement(ApplicationDecisionEmail, { data }),
    })
    if (error) {
      console.error("[Email] Application decision failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Application decision error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * Send a direct meeting invite email (by email search)
 */
export async function sendMeetingInviteEmail(
  to: string,
  data: MeetingEmailData & { inviteeName?: string; inviteeAvatarUrl?: string }
) {
  const subject = `${data.hostName} invited you to ${data.meetingTitle}`

  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject,
      react: React.createElement(MeetingInviteEmail, { data }),
    })
    if (error) {
      console.error("[Email] Invite failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Invite error:", err)
    return { success: false, error: "Failed to send invite" }
  }
}

/* ─── Course enrollment lifecycle ─── */


export type EnrollmentEmailData = {
  /** The learner's account email — also printed as the address they sign in with. */
  to: string
  firstName: string
  courseTitle: string
  courseId: string
  /** null = live immediately (plain confirmation, no countdown framing). */
  availableAtIso: string | null
  isPaid: boolean
  price: number
  /** Package bought; null for pre-enrolments and single-price courses. */
  packageName: string | null
}

function formatLaunch(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  })
}

function EnrollmentConfirmationEmail({ data }: { data: EnrollmentEmailData }) {
  const courseUrl = `${APP_URL}/dashboard/courses/${data.courseId}`
  const dashboardUrl = appUrl("/dashboard")
  return (
    <Frame
      preview={data.availableAtIso ? `You're enrolled in ${data.courseTitle}` : `${data.courseTitle} is open for you`}
      eyebrow={data.availableAtIso ? "Seat reserved" : "Enrollment confirmed"}
      title={data.availableAtIso ? "You're enrolled" : "Your program is open"}
      lead={
        data.availableAtIso
          ? `${data.firstName ? `${data.firstName}, your` : "Your"} seat on ${data.courseTitle} is reserved.`
          : `${data.firstName ? `${data.firstName}, everything` : "Everything"} is ready. Start whenever you like.`
      }
      ctaLabel={data.availableAtIso ? "View the course" : "Start learning"}
      ctaUrl={courseUrl}
    >
      {data.availableAtIso ? (
        <>
          <Facts
            rows={[
              ["Program", data.courseTitle],
              ["Opens on", formatLaunch(data.availableAtIso)],
              ["Sign in with", data.to],
            ]}
          />
          <Text style={sub}>
            Nothing was charged today.
            {data.isPaid
              ? ` Payment ($${data.price.toFixed(2)}) is only asked for when the course is live and you choose to start.`
              : ""}
          </Text>
          {/* Sign-in details (owner meeting 2026-10-03). Never a password:
              the account is the WorldStreet account they signed up with. */}
          <Text style={sub}>
            We will email you the moment it goes live. Until then, sign in at{" "}
            <Link href={dashboardUrl}>{dashboardUrl}</Link> to open the WMA Student Portal.
          </Text>
        </>
      ) : (
        <>
          <Facts
            rows={[
              ["Program", data.courseTitle],
              ...(data.packageName ? ([["Plan", data.packageName]] as const) : []),
              ["Sign in with", data.to],
            ]}
          />
          <Text style={stepsTitle}>What to do next</Text>
          <Steps
            items={[
              <>
                Sign in at <Link href={dashboardUrl}>{dashboardUrl}</Link> with your WorldStreet account.
              </>,
              <>
                Open <Link href={appUrl("/dashboard/my-courses")}>My programs</Link> to start your lessons.
              </>,
              <>
                Check <Link href={appUrl("/dashboard/meetings")}>My classes</Link> for your live class times.
              </>,
            ]}
          />
        </>
      )}
    </Frame>
  )
}

export async function sendEnrollmentConfirmationEmail(data: EnrollmentEmailData) {
  if (!data.to) return { success: false, error: "No recipient" }
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: data.availableAtIso
        ? `You're enrolled: ${data.courseTitle}`
        : `Enrollment confirmed: ${data.courseTitle}`,
      react: React.createElement(EnrollmentConfirmationEmail, { data }),
    })
    if (error) {
      console.error("[Email] Enrollment confirmation failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Enrollment confirmation error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

export type WelcomeEmailData = {
  to: string
  firstName: string
  /** "Monday 16 November" while a cohort is upcoming; null omits the line. */
  cohortStartLabel: string | null
}

/** The Student Portal, in §11's order — the labels are the sidebar's (keep them in step). */
const PORTAL_MAP = [
  { label: "My programs", path: "/dashboard/my-courses", body: "Your lessons and your progress." },
  { label: "My classes", path: "/dashboard/meetings", body: "Live classes and their times." },
  { label: "Recordings", path: "/dashboard/recordings", body: "Past live classes, to watch again." },
  { label: "Assignments", path: "/dashboard/assignments", body: "Practical work to hand in." },
  { label: "Assessments", path: "/dashboard/assessments", body: "Knowledge checks and final exams." },
  { label: "My points", path: "/dashboard/points", body: "Points you earn as you learn." },
  { label: "Communities", path: "/dashboard/communities", body: "Your program, school and Academy groups." },
] as const

function WelcomeEmail({ data }: { data: WelcomeEmailData }) {
  const portalUrl = appUrl("/dashboard")
  return (
    <Frame
      preview="Your WMA Student Portal is ready"
      eyebrow="Payment confirmed"
      title="Welcome to the Academy"
      lead={`${data.firstName ? `${data.firstName}, your` : "Your"} place at ${BRAND.name} is ready.`}
      ctaLabel="Open the Student Portal"
      ctaUrl={portalUrl}
    >
      <Facts
        rows={[
          ["Sign in with", data.to],
          ...(data.cohortStartLabel ? ([["Cohort begins", data.cohortStartLabel]] as const) : []),
        ]}
      />
      <Text style={sub}>
        {/* No "password": an account opened with Google or KingsChat has none (2026-11-11). */}
        Sign in at <Link href={portalUrl}>{portalUrl}</Link> with your WorldStreet account, the same way you sign in
        on worldstreetgold.com.
      </Text>
      <Text style={{ ...stepsTitle, marginTop: "28px" }}>Your WMA Student Portal</Text>
      <table cellPadding={0} cellSpacing={0} role="presentation" width="100%" style={{ margin: "0 0 14px", borderTop: HAIRLINE }}>
        <tbody>
          {PORTAL_MAP.map((row) => (
            <tr key={row.path}>
              <td width={150} style={{ padding: "12px 12px 12px 0", borderBottom: HAIRLINE, verticalAlign: "top" }}>
                <Text style={{ margin: 0, fontSize: "15px", lineHeight: "22px" }}>
                  <Link href={appUrl(row.path)}>
                    <strong>{row.label}</strong>
                  </Link>
                </Text>
              </td>
              <td style={{ padding: "12px 0", borderBottom: HAIRLINE, verticalAlign: "top" }}>
                <Text style={{ ...muted, margin: 0, fontSize: "14px", lineHeight: "22px" }}>{row.body}</Text>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Text style={muted}>What each page holds depends on the plan you chose.</Text>
    </Frame>
  )
}

export async function sendWelcomeEmail(
  data: WelcomeEmailData
): Promise<{ success: true } | { success: false; error: string }> {
  if (!data.to) return { success: false, error: "No recipient" }
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `Welcome to ${BRAND.name}`,
      react: React.createElement(WelcomeEmail, { data }),
    })
    if (error) {
      console.error("[Email] Welcome failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Welcome error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

export type CourseLiveEmailData = {
  to: string
  firstName: string
  courseTitle: string
  courseId: string
  isPaid: boolean
  /** Whole USD. With `fromPrice`, the cheapest enabled package. */
  price: number
  /** The course sells packages, so there is no single price: quote "from $X". */
  fromPrice: boolean
}

function CourseLiveEmail({ data }: { data: CourseLiveEmailData }) {
  const courseUrl = `${APP_URL}/dashboard/courses/${data.courseId}`
  // A packaged course has no single price — quote its cheapest tier.
  const priceLabel = data.fromPrice
    ? `from $${data.price.toLocaleString("en-US")}`
    : `$${data.price.toFixed(2)}`
  return (
    <Frame
      preview={`${data.courseTitle} is now live`}
      eyebrow="Now live"
      title="Your course is live"
      lead={`${data.firstName ? `${data.firstName}, you` : "You"} can start today.`}
      ctaLabel={data.isPaid ? `Start course (${priceLabel})` : "Start course"}
      ctaUrl={courseUrl}
    >
      <Facts rows={[["Program", data.courseTitle], ["Your seat", "Reserved"]]} />
      <Text style={sub}>
        {data.isPaid
          ? `Start whenever you are ready. Payment (${priceLabel}) happens when you start, and your seat is already reserved.`
          : "It is free and your seat is already reserved, so you can go straight in."}
      </Text>
    </Frame>
  )
}

export async function sendCourseLiveEmail(data: CourseLiveEmailData) {
  if (!data.to) return { success: false, error: "No recipient" }
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `Now live: ${data.courseTitle}`,
      react: React.createElement(CourseLiveEmail, { data }),
    })
    if (error) {
      console.error("[Email] Course live failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Course live error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/* ─── Pay-later nudge (Phase 9) ─── */

export type FinishEnrollingEmailData = {
  to: string
  firstName: string
  courseTitle: string
  schoolName: string
  /** Root-relative checkout path, query included. */
  checkoutPath: string
  /** Whole USD; 0 = free; null = unknown, so the email quotes no price. */
  price: number | null
  /** A ladder with no package chosen: quote "from $X". */
  fromPrice: boolean
  /** The second email says it is the last. */
  final: boolean
}

function FinishEnrollingEmail({ data }: { data: FinishEnrollingEmailData }) {
  const url = `${APP_URL}${data.checkoutPath}`
  const priceLabel =
    data.price === null
      ? null
      : data.price === 0
        ? "free"
        : `${data.fromPrice ? "from " : ""}$${data.price.toLocaleString("en-US")}`
  return (
    <Frame
      preview={`${data.courseTitle} is saved for you`}
      eyebrow="Saved for you"
      title="Your place is saved"
      lead={`${data.firstName ? `${data.firstName}, it` : "It"} is still here whenever you are ready.`}
      ctaLabel="Finish enrolling"
      ctaUrl={url}
    >
      <Facts
        rows={[
          ["Program", data.courseTitle],
          ["School", data.schoolName],
          ...(priceLabel ? ([["Price", priceLabel]] as const) : []),
        ]}
      />
      {data.final && <Text style={muted}>This is the last reminder we&apos;ll send about it.</Text>}
    </Frame>
  )
}

export async function sendFinishEnrollingEmail(data: FinishEnrollingEmailData) {
  if (!data.to) return { success: false, error: "No recipient" }
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `Still thinking about ${data.courseTitle}?`,
      react: React.createElement(FinishEnrollingEmail, { data }),
    })
    if (error) {
      console.error("[Email] Finish enrolling failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Finish enrolling error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/* ─── Paying by transfer: ESPEE (owner meeting, 2026-10-03), bank and USDT (2026-11-05) ─── */

/** One message, one button — the learner-facing ESPEE notices. */
function PaymentNoticeEmail({
  preview,
  eyebrow,
  title,
  lead,
  children,
  ctaLabel,
  ctaUrl,
}: {
  preview: string
  eyebrow?: string
  title: string
  lead?: React.ReactNode
  children: React.ReactNode
  ctaLabel: string
  ctaUrl: string
}) {
  return (
    <Frame preview={preview} eyebrow={eyebrow} title={title} lead={lead} ctaLabel={ctaLabel} ctaUrl={ctaUrl}>
      {children}
    </Frame>
  )
}

/** New transfer proof (ESPEE, bank or USDT) to review — one per admin. */
export async function sendEspeePaymentAdminEmail(
  to: string,
  data: {
    /** "ESPEES", "Bank transfer", "USDT (TRC20)" … */
    methodLabel: string
    learnerName: string
    learnerAvatarUrl?: string
    courseTitle: string
    packageName: string | null
    amountLabel: string
    transferReference: string
    reviewUrl: string
  }
) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: `New ${data.methodLabel} payment to review — ${data.learnerName}`,
      react: React.createElement(SimplePipelineEmail, {
        preview: `${data.learnerName} sent ${data.amountLabel}`,
        title: `New ${data.methodLabel} payment to review`,
        bodyText: `${data.learnerName} sent ${data.amountLabel} for ${data.courseTitle}${
          data.packageName ? ` — ${data.packageName}` : ""
        }. Transfer reference: ${data.transferReference}. Check the receipt, then approve or reject it.`,
        ctaLabel: "Review payment",
        ctaUrl: data.reviewUrl,
        avatarUrl: data.learnerAvatarUrl,
        avatarName: data.learnerName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] ESPEE admin alert error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

export type EspeeLearnerEmailData = {
  /** "ESPEES", "Bank transfer", "USDT (TRC20)" … */
  methodLabel: string
  to: string
  firstName: string
  courseTitle: string
  packageName: string | null
  amountLabel: string
}

/** "We received your proof — the WMA Student Portal opens once it's confirmed." */
export async function sendEspeeProofReceivedEmail(data: EspeeLearnerEmailData) {
  if (!data.to) return { success: false, error: "No recipient" }
  const statusUrl = appUrl("/dashboard/checkout/pending")
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `We received your payment proof: ${data.courseTitle}`,
      react: (
        <PaymentNoticeEmail
          preview={`Your ${data.methodLabel} payment of ${data.amountLabel} is being checked`}
          title="We received your proof"
          ctaLabel="View payment status"
          ctaUrl={statusUrl}
        >
          <Text style={sub}>
            {data.firstName ? `Thanks, ${data.firstName}. We` : "Thanks. We"} received your proof of{" "}
            <strong>{data.amountLabel}</strong> for <strong>{data.courseTitle}</strong>
            {data.packageName ? `, ${data.packageName}` : ""}.
          </Text>
          <Text style={sub}>
            Our team checks every transfer by hand. The WMA Student Portal opens once it&apos;s confirmed, and we&apos;ll
            email you the moment it is.
          </Text>
        </PaymentNoticeEmail>
      ),
    })
    if (error) {
      console.error("[Email] ESPEE proof received failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] ESPEE proof received error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** "We couldn't confirm your payment", with the admin's reason and a way back to checkout. */
export async function sendEspeePaymentRejectedEmail(
  data: EspeeLearnerEmailData & { reason: string; checkoutUrl: string }
) {
  if (!data.to) return { success: false, error: "No recipient" }
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `Payment not confirmed: ${data.courseTitle}`,
      react: (
        <PaymentNoticeEmail
          preview={`We couldn't confirm your ${data.methodLabel} payment of ${data.amountLabel}`}
          title="Payment not confirmed"
          ctaLabel="Try again"
          ctaUrl={data.checkoutUrl}
        >
          <Text style={sub}>
            {data.firstName ? `${data.firstName}, we` : "We"} couldn&apos;t confirm your {data.methodLabel} payment of{" "}
            <strong>{data.amountLabel}</strong> for <strong>{data.courseTitle}</strong>
            {data.packageName ? `, ${data.packageName}` : ""}.
          </Text>
          <Text
            style={{
              ...sub,
              margin: "16px 0 0",
              padding: "12px 14px",
              backgroundColor: "#F5F4F3",
              borderRadius: "10px",
              color: "#292524",
              textAlign: "left" as const,
            }}
          >
            {data.reason}
          </Text>
          <Text style={{ ...muted, marginTop: "12px" }}>
            Nothing has been opened yet. You can send a new proof from checkout, or write to{" "}
            {BRAND.supportEmail} if you think this is a mistake.
          </Text>
        </PaymentNoticeEmail>
      ),
    })
    if (error) {
      console.error("[Email] ESPEE rejection failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] ESPEE rejection error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * "Your place is ready": an admin recorded a payment the learner made outside
 * the platform (team, 2026-11-06), and no Academy account has their email yet.
 * Sign-in stays on the hub (owner, 2026-11-03), so it never carries a
 * password: it names the address to sign in or sign up with.
 */
export async function sendAccessReadyEmail(data: {
  to: string
  name: string
  courseTitle: string
  packageName: string | null
  /** The hub's sign-up link back to the Academy (registerUrl). */
  registerHref: string
}) {
  if (!data.to) return { success: false, error: "No recipient" }
  const academyUrl = appUrl("/dashboard")
  const registerHref = data.registerHref.startsWith("/") ? `${APP_URL}${data.registerHref}` : data.registerHref
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `Your place is ready: ${data.courseTitle}`,
      react: (
        <PaymentNoticeEmail
          preview={`${data.courseTitle} is ready for you. There is nothing to pay on the website.`}
          eyebrow="Payment recorded"
          title="Your place is ready"
          lead={`${data.name ? `${data.name}, we` : "We"} have recorded your payment. There is nothing to pay on the website.`}
          ctaLabel="Create your account"
          ctaUrl={registerHref}
        >
          <Facts
            rows={[
              ["Program", data.courseTitle],
              ...(data.packageName ? ([["Plan", data.packageName]] as const) : []),
              ["Sign in with", data.to],
            ]}
          />
          <Text style={stepsTitle}>How to get in</Text>
          <Steps
            items={[
              <>
                Create your free WorldStreet account with <strong>{data.to}</strong>. It must be this exact email
                address.
              </>,
              <>
                Sign in to the Academy at <Link href={academyUrl}>{academyUrl}</Link>.
              </>,
              <>Your program opens by itself the first time you sign in.</>,
            ]}
          />
          <Text style={{ ...muted, marginTop: "16px" }}>
            Already have a WorldStreet account with this email? <Link href={academyUrl}>Sign in to the Academy</Link>.
          </Text>
        </PaymentNoticeEmail>
      ),
    })
    if (error) {
      console.error("[Email] Access ready failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Access ready error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/**
 * "You've been added as an instructor": an admin put this email on a program's
 * teaching faculty before it had an Academy account (team, 2026-12-19). Like
 * the access-ready email it names the address to sign up with, never a password.
 */
export async function sendFacultyInviteEmail(data: { to: string; courseTitle: string; registerHref: string }) {
  if (!data.to) return { success: false, error: "No recipient" }
  const instructorUrl = appUrl("/instructor")
  const registerHref = data.registerHref.startsWith("/") ? `${APP_URL}${data.registerHref}` : data.registerHref
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: `You're an instructor for ${data.courseTitle}`,
      react: (
        <PaymentNoticeEmail
          preview={`You have been added as an instructor for ${data.courseTitle}. Create your account to start.`}
          eyebrow="Teaching faculty"
          title="You've been added as an instructor"
          lead={`WorldStreet Mastery Academy has added you to the teaching faculty of ${data.courseTitle}.`}
          ctaLabel="Create your account"
          ctaUrl={registerHref}
        >
          <Facts
            rows={[
              ["Program", data.courseTitle],
              ["Sign in with", data.to],
            ]}
          />
          <Text style={stepsTitle}>How to get in</Text>
          <Steps
            items={[
              <>
                Create your free WorldStreet account with <strong>{data.to}</strong>. It must be this exact email
                address.
              </>,
              <>
                Open your instructor dashboard at <Link href={instructorUrl}>{instructorUrl}</Link>.
              </>,
              <>Your program is there the first time you sign in. Schedule classes under Live Classroom.</>,
            ]}
          />
          <Text style={{ ...muted, marginTop: "16px" }}>
            Already have a WorldStreet account with this email? <Link href={instructorUrl}>Sign in to the Academy</Link>.
          </Text>
        </PaymentNoticeEmail>
      ),
    })
    if (error) {
      console.error("[Email] Faculty invite failed:", error)
      return { success: false, error: error.message }
    }
    return { success: true }
  } catch (err) {
    console.error("[Email] Faculty invite error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/* ─── Academy Marketplace (owner, 2026-10-05) ─── */

/** The quoted reason or note in a decision email — the same panel the ESPEE rejection uses. */
function NoteBox({ text }: { text: string }) {
  return (
    <Text
      style={{
        ...sub,
        margin: "16px 0 0",
        padding: "12px 14px",
        backgroundColor: "#F5F4F3",
        borderRadius: "10px",
        color: "#292524",
        textAlign: "left" as const,
      }}
    >
      {text}
    </Text>
  )
}

/** New seller application — one per admin (follows sendNewApplicationAdminEmail). */
export async function sendNewSellerApplicationAdminEmail(
  to: string,
  data: { applicantName: string; applicantAvatarUrl?: string; topic: string; schoolName: string; reviewUrl: string }
) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: `New Marketplace Creator — ${data.applicantName}`,
      react: React.createElement(SimplePipelineEmail, {
        preview: `${data.applicantName} joined the marketplace as a creator`,
        title: "New Marketplace Creator",
        bodyText: `${data.applicantName} joined the marketplace to sell “${data.topic}” (${data.schoolName}). Their courses reach the review queue when they submit them.`,
        ctaLabel: "View creators",
        ctaUrl: data.reviewUrl,
        avatarUrl: data.applicantAvatarUrl,
        avatarName: data.applicantName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Admin new-seller error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** The seller application's outcome: approved (open the seller area) or rejected (with the reason). */
export async function sendSellerDecisionEmail(data: {
  to: string
  firstName: string
  approved: boolean
  reason: string | null
  /** Approved: the seller area. Rejected: the application page. */
  ctaUrl: string
}) {
  if (!data.to) return { success: false, error: "No recipient" }
  const who = data.firstName ? `${data.firstName}, ` : ""
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: data.approved ? "You're approved to sell on the marketplace" : "Your Marketplace Creator application",
      react: React.createElement(SimplePipelineEmail, {
        preview: data.approved ? "Create your first marketplace course" : "About your Marketplace Creator application",
        title: data.approved ? "You're approved to sell" : "Application not approved",
        bodyText: data.approved
          ? `${who}welcome to the ${BRAND.name} marketplace. Create your course, add your lessons and submit it for review — we publish it once it meets the quality standards.`
          : `${who}thank you for applying to sell on the ${BRAND.name} marketplace. We can't approve your application yet.`,
        ctaLabel: data.approved ? "Create your course" : "View your application",
        ctaUrl: data.ctaUrl,
        extra: !data.approved && data.reason ? React.createElement(NoteBox, { text: data.reason }) : undefined,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Seller decision error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** A seller submitted a marketplace course for review — one per admin. */
export async function sendCourseReviewAdminEmail(
  to: string,
  data: { sellerName: string; sellerAvatarUrl?: string; courseTitle: string; reviewUrl: string }
) {
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to,
      subject: `Course to review — ${data.courseTitle}`,
      react: React.createElement(SimplePipelineEmail, {
        preview: `${data.sellerName} submitted a course for review`,
        title: "A marketplace course is waiting for review",
        bodyText: `${data.sellerName} submitted “${data.courseTitle}”. Check it against the quality standards, then approve it or request changes.`,
        ctaLabel: "Open the review queue",
        ctaUrl: data.reviewUrl,
        avatarUrl: data.sellerAvatarUrl,
        avatarName: data.sellerName,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Course review admin error:", err)
    return { success: false, error: "Failed to send email" }
  }
}

/** The review's outcome for the seller: published, or changes requested with the reviewer's note. */
export async function sendCourseReviewDecisionEmail(data: {
  to: string
  firstName: string
  courseTitle: string
  approved: boolean
  note: string | null
  /** Approved: the live course page. Changes requested: the editor. */
  ctaUrl: string
}) {
  if (!data.to) return { success: false, error: "No recipient" }
  const who = data.firstName ? `${data.firstName}, ` : ""
  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: data.to,
      subject: data.approved ? `Published: ${data.courseTitle}` : `Changes requested: ${data.courseTitle}`,
      react: React.createElement(SimplePipelineEmail, {
        preview: data.approved ? "Your course is live on the marketplace" : "A few changes before we can publish",
        title: data.approved ? "Your course is live" : "Changes requested",
        bodyText: data.approved
          ? `${who}“${data.courseTitle}” passed review and is now on the marketplace. Share your own link from the Creator area — sales through it earn you the larger share.`
          : `${who}“${data.courseTitle}” needs a few changes before we can publish it. Make them in the editor and submit it again.`,
        ctaLabel: data.approved ? "View your course" : "Edit your course",
        ctaUrl: data.ctaUrl,
        extra: data.note ? React.createElement(NoteBox, { text: data.note }) : undefined,
      }),
    })
    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err) {
    console.error("[Email] Course review decision error:", err)
    return { success: false, error: "Failed to send email" }
  }
}
