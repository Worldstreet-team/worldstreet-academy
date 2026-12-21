/**
 * Sends a browser error to /api/events, where it lands in the event log.
 * Never throws: a broken reporter must not add a second error to the page.
 */

export type ClientErrorKind = "error" | "unhandledrejection" | "boundary"

const REPEAT_WINDOW_MS = 60_000
const MAX_PER_PAGE = 5
const MAX_TRACKED = 200

type ReportState = { count: number; lastSent: Map<string, number> }

const state: ReportState = { count: 0, lastSent: new Map() }

/** Browser noise nobody can act on. "Load failed" is Safari's text for app fetch failures too, so only extension stacks drop it. */
export function isNoise(message: string, stack: string | undefined): boolean {
  if (/ResizeObserver loop/.test(message)) return true
  if (/^Script error\.?$/.test(message)) return true
  if (stack && /chrome-extension:\/\/|moz-extension:\/\//.test(stack)) return true
  return false
}

/** Pure decision: false when the report is noise, a repeat within a minute, or over the page cap. Updates `s`. */
export function shouldReport(s: ReportState, message: string, stack: string | undefined, now: number): boolean {
  if (isNoise(message, stack)) return false
  if (s.count >= MAX_PER_PAGE) return false
  const last = s.lastSent.get(message)
  if (last !== undefined && now - last < REPEAT_WINDOW_MS) return false
  if (s.lastSent.size > MAX_TRACKED) s.lastSent.clear()
  s.lastSent.set(message, now)
  s.count++
  return true
}

const STALE_RELOAD_KEY = "wsa-stale-action-reload"

/**
 * After a deploy, a tab still open on the old build calls server actions that no longer exist:
 * "Failed to find Server Action". A reload loads the new build. Reloads at most once a minute,
 * so a real bug that repeats cannot loop the page. Returns true when it reloaded.
 */
export function reloadForStaleDeploy(error: unknown): boolean {
  if (typeof window === "undefined") return false
  if (!(error instanceof Error) || !/Failed to find Server Action/.test(error.message)) return false
  try {
    const last = Number(sessionStorage.getItem(STALE_RELOAD_KEY) ?? 0)
    if (Date.now() - last < 60_000) return false
    sessionStorage.setItem(STALE_RELOAD_KEY, String(Date.now()))
  } catch {
    return false
  }
  window.location.reload()
  return true
}

export function reportClientError(kind: ClientErrorKind, error: unknown, digest?: string): void {
  if (typeof window === "undefined") return
  try {
    const isError = error instanceof Error
    const message = (isError ? error.message : String(error)) || "(empty error)"
    const stack = isError ? error.stack : undefined
    if (!shouldReport(state, message, stack, Date.now())) return

    const json = JSON.stringify({
      kind,
      message: message.slice(0, 1000),
      stack: stack?.slice(0, 4000),
      url: (location.pathname + location.search).slice(0, 300),
      digest: digest?.slice(0, 80),
    })
    const body = new Blob([json], { type: "application/json" })
    if (!navigator.sendBeacon?.("/api/events", body)) {
      void fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: json,
        keepalive: true,
      }).catch(() => {})
    }
  } catch {
    // Never throw from the reporter.
  }
}
