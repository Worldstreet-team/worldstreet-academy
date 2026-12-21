"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"

import { joinMeeting } from "@/lib/actions/meetings"
import { rtkClient, type RoomStatus } from "@/lib/rtk-client"
import { reportClientError } from "@/lib/report-client-error"

const getStatus = () => rtkClient.status

/** Seconds to wait before each try at getting back into the room (about a minute and a half in all). */
const RETRY_AFTER_S = [0, 3, 6, 10, 15, 20, 30]
/** A phone with no signal waits for it instead of burning its tries, up to this long. */
const OFFLINE_WAIT_MS = 10 * 60_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function online(): Promise<void> {
  if (navigator.onLine) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener("online", done)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, OFFLINE_WAIT_MS)
    window.addEventListener("online", done)
  })
}

/**
 * 2026-12-21: keeps someone in their class when the connection dies. A phone that slept, changed
 * network or sat in the background used to leave the person on a room screen that was no longer
 * connected to anything, with no word ("the class dropped"). When the SDK gives up on the room,
 * this joins it again with a fresh token and puts the mic and camera back the way they were.
 *
 * Returns the room status for the screen ("reconnecting", sound blocked).
 */
export function useRoomLink(opts: {
  /** The room the person is in; null when not in one. */
  meetingId: string | null
  /** Back in the room, on a new connection: reload the people in it and show the mic/camera as given. */
  onRejoined: (state: { micOn: boolean; camOn: boolean }) => void
  /** Could not get back in. `reason` is the server's refusal ("Meeting has ended"), or null when the network never came back. */
  onGaveUp: (reason: string | null) => void
}): RoomStatus {
  const status = useSyncExternalStore(rtkClient.subscribe, getStatus, getStatus)
  const latest = useRef(opts)
  useEffect(() => {
    latest.current = opts
  })
  const busy = useRef(false)

  useEffect(() => {
    const meetingId = opts.meetingId
    if (status.link !== "lost" || !meetingId || busy.current) return
    busy.current = true
    const stillThere = () => latest.current.meetingId === meetingId

    async function rejoin(meetingId: string): Promise<void> {
      const micOn = !!rtkClient.micTrack
      const camOn = !!rtkClient.client?.self.videoEnabled
      for (const wait of RETRY_AFTER_S) {
        await sleep(wait * 1000)
        await online()
        if (!stillThere()) return
        const res = await joinMeeting(meetingId).catch(() => null)
        if (!stillThere()) return
        // A refusal is final (the class ended, the person was removed); a failed request or a server error is not.
        if (res && !res.success && !res.retry) {
          reportClientError("error", new Error(`[class] rejoin refused: ${res.error}`))
          return latest.current.onGaveUp(res.error ?? "Couldn't rejoin the class")
        }
        if (!res?.authToken) continue
        try {
          await rtkClient.init(res.authToken, { audio: false, video: false }, { roomAudio: true })
          await rtkClient.joinRoom()
        } catch {
          continue
        }
        if (!stillThere()) {
          // The person left while this rejoin was in flight; a failed leave must not surface as an unhandled rejection.
          await rtkClient.leaveRoom().catch(() => {})
          return
        }
        // The browser already allowed the mic and camera, so they come back without a new prompt.
        const mic = micOn && (await rtkClient.micOn().then(() => true, () => false))
        // The SDK swallows its own errors, so read the camera's state back instead of trusting the call.
        if (camOn) await rtkClient.client?.self.enableVideo().catch(() => {})
        return latest.current.onRejoined({ micOn: mic, camOn: !!rtkClient.client?.self.videoEnabled })
      }
      if (!stillThere()) return
      reportClientError("error", new Error("[class] rejoin gave up: no connection"))
      latest.current.onGaveUp(null)
    }

    void rejoin(meetingId).finally(() => {
      busy.current = false
    })
  }, [status.link, opts.meetingId])

  return status
}
