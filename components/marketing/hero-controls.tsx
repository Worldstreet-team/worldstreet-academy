"use client"

import * as React from "react"

/** How long each featured program holds the hero's stage. */
export const SLIDE_MS = 6000

/**
 * The featured program's clock: calls `onDone` once the current slide has been on
 * stage for SLIDE_MS of RUNNING time. Holding (`running` false) keeps what
 * is left, so a hover or a hidden tab resumes where it stopped; a new slide
 * (`slide`) starts a fresh dwell.
 */
export function useSlideClock(slide: number, running: boolean, onDone: () => void) {
  const left = React.useRef(SLIDE_MS)
  const done = React.useRef(onDone)
  React.useEffect(() => {
    done.current = onDone
  })
  // Cleanups run before bodies, so a slide change banks the old dwell first
  // and this reset wins.
  React.useEffect(() => {
    left.current = SLIDE_MS
  }, [slide])
  React.useEffect(() => {
    if (!running) return
    const start = performance.now()
    const t = window.setTimeout(() => {
      left.current = SLIDE_MS
      done.current()
    }, Math.max(0, left.current))
    return () => {
      window.clearTimeout(t)
      left.current -= performance.now() - start
    }
  }, [slide, running])
}

/** Whether a real share of `ref` is on screen. A `display: none` element never is. */
export function useOnScreen(ref: React.RefObject<HTMLElement | null>) {
  const [on, setOn] = React.useState(false)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1]
        setOn(e.isIntersecting && e.intersectionRatio >= 0.2)
      },
      { threshold: [0, 0.2, 0.4] }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [ref])
  return on
}

export function useTabVisible() {
  const [visible, setVisible] = React.useState(true)
  React.useEffect(() => {
    const sync = () => setVisible(document.visibilityState === "visible")
    sync()
    document.addEventListener("visibilitychange", sync)
    return () => document.removeEventListener("visibilitychange", sync)
  }, [])
  return visible
}
