/**
 * Module-level RTK (Dyte) client singleton.
 * Completely decoupled from React lifecycle — survives re-renders, HMR, and strict mode.
 *
 * Usage:
 *   import { rtkClient } from "@/lib/rtk-client"
 *   const client = await rtkClient.init(authToken, { audio: true, video: false })
 *   await client.joinRoom()
 *   // ... later
 *   await rtkClient.destroy()
 */

// The RTK Client type from the core package
import type { default as RTKClientInstance } from "@cloudflare/realtimekit"
import { reportClientError } from "@/lib/report-client-error"

type RTKEventCallback = (...args: unknown[]) => void

/**
 * Where a listener attaches: "self" → client.self, "participants" →
 * client.participants.joined (per-peer events), "broadcast" →
 * client.participants itself (room-wide events such as `broadcastedMessage`,
 * which the whiteboard uses).
 */
type RTKListenerTarget = "self" | "participants" | "broadcast"

/** What the class screen needs to know that the SDK only says in passing. */
export interface RoomStatus {
  /** The browser won't play the class's sound until the person taps the page. */
  soundBlocked: boolean
  /** "reconnecting": the SDK is getting the room back itself. "lost": it gave up, the page rejoins. */
  link: "ok" | "reconnecting" | "lost"
}

interface RTKClientManager {
  /** The current Dyte/RTK client instance */
  client: RTKClientInstance | null

  /** Initialize a new client (destroys any existing one first) */
  init(
    authToken: string,
    defaults?: { audio?: boolean; video?: boolean },
    /** roomAudio: a class or meeting room (the SDK plays everyone's sound). 1:1 calls play their own. */
    options?: { roomAudio?: boolean }
  ): Promise<RTKClientInstance>

  /** Join the RTK room */
  joinRoom(): Promise<void>

  /** Leave the room and clean up */
  leaveRoom(): Promise<void>

  /** Destroy the client completely */
  destroy(): Promise<void>

  /** Register an event listener (persists across React re-renders) */
  on(event: string, target: RTKListenerTarget, callback: RTKEventCallback): void

  /** Remove an event listener */
  off(event: string, target: RTKListenerTarget, callback: RTKEventCallback): void

  /** Remove all event listeners */
  offAll(): void

  /** Whether the client has joined a room */
  isInRoom: boolean

  /** Turn the mic on with a track this module owns. Throws when the mic is blocked or the SDK refuses. */
  micOn(): Promise<void>

  /** Mute and RELEASE the microphone (the SDK's own mute keeps it captured). */
  micOff(): Promise<void>

  /** The live mic track while unmuted (for the speaking meter); null when muted. */
  micTrack: MediaStreamTrack | null

  /** Room status. The same object until something changes, so it works with useSyncExternalStore. */
  status: RoomStatus
  subscribe(listener: () => void): () => void

  /** Start the class's sound after the browser blocked it. Must run inside a tap or key press. */
  unlockSound(): void

  /** Speaker for the room's sound (the phone loudspeaker button). */
  setSpeaker(deviceId: string): void

  /** Called when the mic stops without the person muting: unplugged, taken by a phone call, or muted by the SDK. */
  onMicLost: (() => void) | null

  /** Pass an in-room event to the room when the server could not deliver it (a server action's `relay`). */
  relay(event: object | undefined): void
}

// Module-level state — survives React lifecycle
let _client: RTKClientInstance | null = null
let _isInRoom = false
let _isInitializing = false
let _isJoining = false
/*
 * 2026-12-15: the class mic. The SDK's disableAudio() only sets track.enabled = false, so a
 * phone that unmuted once kept its microphone captured for the rest of the class and stayed
 * on the quiet call-volume sound ("can barely hear the instructor"). We own the track
 * instead (self.enableAudio(customTrack)) and stop it on mute, which gives the phone its
 * normal loud media sound back.
 */
let _mic: MediaStreamTrack | null = null

function _stopMic() {
  _mic?.stop()
  _mic = null
  void _boost?.close().catch(() => {})
  _boost = null
}

/**
 * 2026-12-21: "the instructor mic is not that loud" on a laptop. Laptop mics sit far from the mouth
 * and the browser's own level control stays low: double the voice and cap the peaks so it cannot clip.
 * Phones are loud enough and their Web Audio is fragile, so they send the microphone as it is.
 */
async function _louder(track: MediaStreamTrack): Promise<MediaStreamTrack> {
  if (!_roomMode || window.matchMedia("(pointer: coarse)").matches) return track
  let ctx: AudioContext | null = null
  try {
    ctx = new AudioContext()
    // resume() never settles on a page nobody has clicked: without sound running, send the plain microphone.
    await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 500))])
    if (ctx.state !== "running") throw new Error("audio not running")
    const out = ctx.createMediaStreamDestination()
    ctx
      .createMediaStreamSource(new MediaStream([track]))
      .connect(new GainNode(ctx, { gain: 2 }))
      .connect(new DynamicsCompressorNode(ctx, { threshold: -6, knee: 0, ratio: 20, attack: 0.003, release: 0.1 }))
      .connect(out)
    const [loud] = out.stream.getAudioTracks()
    if (!loud) throw new Error("no boosted track")
    _boost = ctx
    return loud
  } catch {
    void ctx?.close().catch(() => {})
    return track
  }
}

/*
 * 2026-12-21: class rooms. Students "couldn't hear the instructor most of the time": the page
 * played each speaker through its own <audio> tag, started once, and ignored a refused play().
 * Browsers refuse sound on a page nobody has tapped yet (a class opened from an email link),
 * so those students sat in silence until the speaker muted and unmuted. The tags also lived in
 * the room screen, so minimising the class cut the sound. In a room the SDK now plays the sound
 * itself (it follows every track change), and this module watches for a refused play, a dropped
 * connection and a dead microphone.
 */
let _roomMode = false
let _status: RoomStatus = { soundBlocked: false, link: "ok" }
const _statusListeners = new Set<() => void>()
let _onMicLost: (() => void) | null = null
let _mutingSelf = false
let _lastMicRecovery = 0
let _reconnectTimer: ReturnType<typeof setTimeout> | null = null
let _hiddenAt = 0
let _backAt = 0
let _boost: AudioContext | null = null
let _wakeLock: WakeLockSentinel | null = null

/* In-room events the room may carry in place of the realtime service (see sendOrRelay in
   lib/actions/meetings.ts). Nothing that ends the class or removes someone: any participant can send these. */
const RELAYED = new Set([
  "meeting:chat",
  "meeting:hand-raised",
  "meeting:hand-lowered",
  "meeting:reaction",
  "meeting:poll",
  "meeting:poll-vote",
  "meeting:stage-request",
  "meeting:stage-request-declined",
  "meeting:stage-request-accepted",
  "meeting:screen-share-permission",
])

/** How long the SDK gets to reconnect by itself before the page rejoins with a fresh token. */
const SDK_RECONNECT_MS = 30_000
/** Back from this long in the background, a phone may have paused the sound: start it again. */
const RESUME_SOUND_AFTER_MS = 5_000
/** A phone back from another app has usually lost the connection for good: rejoin after this, not 30 s of silence. */
const BACK_RECONNECT_MS = 5_000

/** One line in the private event log: the only view we have of what a learner's phone did in a class. */
function _note(what: string) {
  reportClientError("error", new Error(`[class] ${what}`))
}

function _setStatus(patch: Partial<RoomStatus>) {
  const next = { ..._status, ...patch }
  if (next.soundBlocked === _status.soundBlocked && next.link === _status.link) return
  _status = next
  _statusListeners.forEach((l) => l())
}

function _subscribe(listener: () => void) {
  _statusListeners.add(listener)
  return () => {
    _statusListeners.delete(listener)
  }
}

function _unlockSound() {
  if (!_status.soundBlocked) return
  // A refused play() comes back through "autoplayError" and sets the flag again.
  _setStatus({ soundBlocked: false })
  void _client?.audio?.play()
}

// A phone that sleeps takes the page to the background, and the class with it.
async function _keepAwake() {
  if (!_roomMode || !_isInRoom || _wakeLock || document.visibilityState !== "visible") return
  try {
    const lock = (await navigator.wakeLock?.request("screen")) ?? null
    lock?.addEventListener("release", () => {
      if (_wakeLock === lock) _wakeLock = null
    })
    _wakeLock = lock
  } catch {
    // Battery saver, or a browser without wake lock: the class still runs.
  }
}

function _onVisibility() {
  if (document.visibilityState !== "visible") {
    _hiddenAt = Date.now()
    return
  }
  if (!_roomMode || !_isInRoom) return
  void _keepAwake()
  if (!_hiddenAt || Date.now() - _hiddenAt <= RESUME_SOUND_AFTER_MS) return
  _backAt = Date.now()
  void _client?.audio?.play()
  // The 30 s wait may have started (and frozen) while the page was in the background.
  if (_status.link === "reconnecting" && _client) _armRejoin(_client)
}

/** Give the SDK a while to reconnect by itself, then have the page rejoin with a fresh token. */
function _armRejoin(client: RTKClientInstance) {
  const ms = Date.now() - _backAt < 15_000 ? BACK_RECONNECT_MS : SDK_RECONNECT_MS
  if (_reconnectTimer) clearTimeout(_reconnectTimer)
  _reconnectTimer = setTimeout(() => {
    if (_client !== client || _status.link !== "reconnecting") return
    _note(`connection not back after ${ms / 1000} s: rejoining`)
    _setStatus({ link: "lost" })
  }, ms)
}

function _micLost() {
  _note("microphone stopped without a mute")
  _stopMic()
  _onMicLost?.()
}

/** Watch one room client. Every handler checks it is still the current client: a replaced one can fire late. */
function _watchRoom(client: RTKClientInstance) {
  const current = () => _client === client
  client.self.on("autoplayError", (err) => {
    // The SDK reports every failed play(), also the harmless "interrupted by a new load".
    if (!current() || err?.name !== "NotAllowedError") return
    if (!_status.soundBlocked) _note("sound blocked until a tap")
    _setStatus({ soundBlocked: true })
  })
  client.self.on("roomLeft", ({ state }) => {
    if (!current()) return
    if (state === "failed") {
      _note("connection failed: rejoining")
      _setStatus({ link: "lost" })
    }
    if (state !== "disconnected") return
    _setStatus({ link: "reconnecting" })
    _armRejoin(client)
  })
  client.self.on("roomJoined", () => {
    if (!current()) return
    if (_reconnectTimer) clearTimeout(_reconnectTimer)
    _setStatus({ link: "ok" })
  })
  client.participants.on("broadcastedMessage", ({ type, payload }) => {
    if (!current() || type !== "class:event") return
    const me = client.self.customParticipantId
    if (payload.from === me || (payload.to && payload.to !== me)) return
    try {
      // The class pages already listen for these as "sse:event" (what the realtime service sends).
      const event = JSON.parse(String(payload.event)) as { type?: unknown }
      if (RELAYED.has(String(event.type))) window.dispatchEvent(new CustomEvent("sse:event", { detail: event }))
    } catch {
      // Not ours, or cut short: nothing to show.
    }
  })
  client.self.on("audioUpdate", ({ audioEnabled }) => {
    // The SDK muted us (a host's force mute, a permission change) while the page shows the mic on.
    if (current() && !audioEnabled && _mic && !_mutingSelf && _status.link === "ok") _micLost()
  })
  if (_roomMode) return
  _roomMode = true
  // capture: a component that stops the event must not keep the sound locked.
  document.addEventListener("click", _unlockSound, true)
  document.addEventListener("touchend", _unlockSound, true)
  document.addEventListener("keydown", _unlockSound, true)
  document.addEventListener("visibilitychange", _onVisibility)
}

/** resetStatus is false when a client is only being replaced (a rejoin): the page still shows "reconnecting". */
function _unwatchRoom(resetStatus: boolean) {
  if (_reconnectTimer) clearTimeout(_reconnectTimer)
  _reconnectTimer = null
  void _wakeLock?.release().catch(() => {})
  _wakeLock = null
  if (resetStatus) _setStatus({ soundBlocked: false, link: "ok" })
  if (!_roomMode) return
  _roomMode = false
  document.removeEventListener("click", _unlockSound, true)
  document.removeEventListener("touchend", _unlockSound, true)
  document.removeEventListener("keydown", _unlockSound, true)
  document.removeEventListener("visibilitychange", _onVisibility)
}
const _listeners: Array<{
  event: string
  target: RTKListenerTarget
  callback: RTKEventCallback
}> = []

// Cached SDK class — preloaded on app mount so init() doesn't pay the dynamic-import cost
let _CachedClientClass: typeof RTKClientInstance | null = null
let _preloadPromise: Promise<typeof RTKClientInstance> | null = null

/**
 * Eagerly import the RTK SDK and cache the constructor.
 * Call this once on app mount (e.g. in CallProvider useEffect).
 * Subsequent calls are no-ops — returns the cached class instantly.
 */
export function preloadRTKSDK(): Promise<typeof RTKClientInstance> {
  if (_CachedClientClass) return Promise.resolve(_CachedClientClass)
  if (_preloadPromise) return _preloadPromise
  _preloadPromise = import("@cloudflare/realtimekit").then(({ default: C }) => {
    _CachedClientClass = C
    console.log("[RTK-Client] SDK preloaded")
    return C
  })
  return _preloadPromise
}

export const rtkClient: RTKClientManager = {
  get client() {
    return _client
  },

  get isInRoom() {
    return _isInRoom
  },

  get micTrack() {
    return _mic && _mic.readyState === "live" ? _mic : null
  },

  get status() {
    return _status
  },

  subscribe: _subscribe,
  unlockSound: _unlockSound,

  setSpeaker(deviceId) {
    _client?.audio?.setSpeakerDevice(deviceId)
  },

  relay(event) {
    if (!event || !_client || !_isInRoom) return
    const to = (event as { to?: string }).to ?? ""
    // The SDK takes flat values only, and allows 5 messages a second: a dropped reaction is not an error.
    _client.participants
      .broadcastMessage("class:event", { event: JSON.stringify(event), from: _client.self.customParticipantId ?? "", to })
      .catch(() => {})
  },

  get onMicLost() {
    return _onMicLost
  },
  set onMicLost(cb) {
    _onMicLost = cb
  },

  async micOn() {
    if (!_client) throw new Error("RTK client not initialized")
    if (_client.self.audioEnabled) return
    // Same processing the SDK asks for by default.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { autoGainControl: true, echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    })
    const [track] = stream.getAudioTracks()
    _stopMic()
    _mic = track
    // "ended" fires when the device goes away (headset unplugged, another app took the mic), not on
    // our own stop(). The speaker kept "talking" to a room that heard nothing: take the default mic
    // once, and say so if that fails too.
    track.addEventListener("ended", () => {
      if (_mic !== track) return
      const again = Date.now() - _lastMicRecovery > 10_000
      _lastMicRecovery = Date.now()
      if (!again) return _micLost()
      rtkClient
        .micOff()
        .then(() => rtkClient.micOn())
        .catch(() => _micLost())
    })
    await _client.self.enableAudio(await _louder(track))
    // The SDK swallows its own errors (no permission in this room, an update already running).
    if (!_client.self.audioEnabled) {
      _stopMic()
      throw new Error("Microphone could not be turned on")
    }
  },

  async micOff() {
    // A track the SDK opened itself (not ours) would stay captured after its mute: stop it too.
    const sdkTrack = _client?.self.rawAudioTrack
    _mutingSelf = true
    try {
      await _client?.self.disableAudio()
    } finally {
      _mutingSelf = false
      if (sdkTrack && sdkTrack !== _mic) sdkTrack.stop()
      _stopMic()
    }
  },

  async init(authToken, defaults, options) {
    // Prevent double-init
    if (_isInitializing) {
      console.log("[RTK-Client] Init already in progress, waiting...")
      // Wait for current init to complete
      while (_isInitializing) {
        await new Promise((r) => setTimeout(r, 50))
      }
      if (_client) return _client
    }

    // Dispose existing client first
    if (_client) {
      console.log("[RTK-Client] Destroying previous client before re-init")
      await this.destroy()
    }

    _isInitializing = true
    try {
      // Use cached SDK class if available, otherwise dynamic import (SSR-safe)
      const ClientClass = _CachedClientClass ?? await preloadRTKSDK()
      console.log("[RTK-Client] Initializing with token:", authToken.slice(0, 20) + "...")

      _client = await ClientClass.init({
        authToken,
        defaults: {
          audio: defaults?.audio ?? true,
          video: defaults?.video ?? false,
        },
        ...(options?.roomAudio ? { modules: { experimentalAudioPlayback: true } } : {}),
      })
      if (options?.roomAudio) _watchRoom(_client)

      console.log("[RTK-Client] Initialized successfully")

      // Re-attach any registered listeners
      for (const { event, target, callback } of _listeners) {
        _attachListener(event, target, callback)
      }

      return _client!
    } catch (err) {
      console.error("[RTK-Client] Init failed:", err)
      _client = null
      throw err
    } finally {
      _isInitializing = false
    }
  },

  async joinRoom() {
    if (!_client) throw new Error("RTK client not initialized")
    if (_isInRoom) {
      console.log("[RTK-Client] Already in room, skipping join")
      return
    }
    if (_isJoining) {
      console.log("[RTK-Client] Join already in progress, waiting...")
      while (_isJoining) {
        await new Promise((r) => setTimeout(r, 50))
      }
      // The join we waited on may have failed: don't report "joined" for it.
      if (!_isInRoom) throw new Error("Join failed")
      return
    }
    _isJoining = true
    try {
      console.log("[RTK-Client] Joining room...")
      await _client.joinRoom()
      _isInRoom = true
      console.log("[RTK-Client] Joined room")
      void _keepAwake()
    } finally {
      _isJoining = false
    }
  },

  async leaveRoom() {
    _stopMic()
    _unwatchRoom(true)
    if (!_client || !_isInRoom) return
    try {
      console.log("[RTK-Client] Leaving room...")
      await _client.leaveRoom()
    } catch {
      // Already left
    }
    _isInRoom = false
  },

  async destroy() {
    _stopMic()
    _unwatchRoom(false)
    if (_client) {
      // Remove all listeners from the actual client
      for (const { event, target, callback } of _listeners) {
        _detachListener(event, target, callback)
      }
      if (_isInRoom) {
        try {
          // A client whose connection died can wait on its "leave" for ever; it must not hold up the rejoin.
          await Promise.race([_client.leaveRoom(), new Promise((r) => setTimeout(r, 3000))])
        } catch {
          // Already left
        }
      }
      _client = null
      _isInRoom = false
    }
  },

  on(event, target, callback) {
    // Store for re-attachment after re-init
    _listeners.push({ event, target, callback })
    // Attach to current client if available
    if (_client) {
      _attachListener(event, target, callback)
    }
  },

  off(event, target, callback) {
    // Remove from stored listeners
    const idx = _listeners.findIndex(
      (l) => l.event === event && l.target === target && l.callback === callback
    )
    if (idx !== -1) _listeners.splice(idx, 1)
    // Detach from current client
    if (_client) {
      _detachListener(event, target, callback)
    }
  },

  offAll() {
    // Detach all from current client
    if (_client) {
      for (const { event, target, callback } of _listeners) {
        _detachListener(event, target, callback)
      }
    }
    _listeners.length = 0
  },
}

function _attachListener(
  event: string,
  target: RTKListenerTarget,
  callback: RTKEventCallback
) {
  if (!_client) return
  if (target === "self") {
    _client.self.on(event as Parameters<typeof _client.self.on>[0], callback as never)
  } else if (target === "participants") {
    _client.participants.joined.on(
      event as Parameters<typeof _client.participants.joined.on>[0],
      callback as never
    )
  } else if (target === "broadcast") {
    _client.participants.on(event as Parameters<typeof _client.participants.on>[0], callback as never)
  }
}

function _detachListener(
  event: string,
  target: RTKListenerTarget,
  callback: RTKEventCallback
) {
  if (!_client) return
  try {
    if (target === "self") {
      _client.self.removeListener(event as Parameters<typeof _client.self.removeListener>[0], callback as never)
    } else if (target === "participants") {
      _client.participants.joined.removeListener(
        event as Parameters<typeof _client.participants.joined.removeListener>[0],
        callback as never
      )
    } else if (target === "broadcast") {
      _client.participants.removeListener(
        event as Parameters<typeof _client.participants.removeListener>[0],
        callback as never
      )
    }
  } catch {
    // Listener may already be removed
  }
}
