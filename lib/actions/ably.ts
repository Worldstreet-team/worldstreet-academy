"use server"

import { getCurrentUser } from "@/lib/auth"
import { createAblyToken } from "@/lib/call-events"

type AblyTokenData = {
  token: string
  expires: number
  issued: number
  capability: string
  clientId: string | undefined
}

let _warnedTokenDown = false

/**
 * Server action to generate a scoped Ably token for the current user.
 * Replaces the previous /api/ably-token route handler.
 *
 * Every failure is `code: "not_configured"`: the client treats that as permanent and stops
 * reconnecting. 2026-12-21: a network error used to be "unavailable" (retried every second, one
 * server action and one log line per try), and every failure is logged once per process only.
 */
export async function getAblyTokenAction(): Promise<
  | { success: true; data: AblyTokenData }
  | { success: false; error: string; code: "unauthorized" | "not_configured" }
> {
  try {
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "Unauthorized", code: "unauthorized" }
    const token = await createAblyToken(user.id.toString())
    // Return plain object for server action serialization
    return {
      success: true,
      data: {
        token: token.token,
        expires: token.expires,
        issued: token.issued,
        capability: token.capability,
        clientId: token.clientId,
      },
    }
  } catch (error) {
    if (!_warnedTokenDown) {
      _warnedTokenDown = true
      console.warn("[Ably] token request failed; live updates are off, pages poll instead:", error)
    }
    return {
      success: false,
      error: "Live updates are unavailable right now",
      code: "not_configured",
    }
  }
}
