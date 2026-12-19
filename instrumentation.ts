import type { Instrumentation } from "next"

/**
 * Feeds the platform event log (lib/events.ts, shown on /admin/events).
 * This file also loads for the edge runtime (middleware), where Mongoose
 * cannot run, so everything is behind the nodejs check.
 */

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { captureConsole } = await import("@/lib/events")
  captureConsole()
}

/** Errors nothing caught: a page render, a route handler or a server action that threw. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { recordEvent, scrub } = await import("@/lib/events")
  const err = error instanceof Error ? error : new Error(String(error))
  await recordEvent({
    level: "error",
    area: "server",
    event: `uncaught.${context.routeType}`,
    message: `${err.name}: ${err.message}`,
    path: request.path,
    digest: "digest" in err && typeof err.digest === "string" ? err.digest : null,
    meta: {
      method: request.method,
      route: context.routePath,
      stack: err.stack ? scrub(err.stack).slice(0, 4000) : undefined,
    },
  })
}
