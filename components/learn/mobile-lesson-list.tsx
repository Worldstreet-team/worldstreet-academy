"use client"
import { CheckIcon, FileIcon, LockIcon, VideoIcon, WifiIcon } from "@/components/icons"

import Link from "next/link"
import Image from "next/image"
import { motion, AnimatePresence, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"
import type { LearnLesson } from "@/lib/actions/student"

import { RenderIcon } from "@/components/shared/render-icon"

type MobileLessonListProps = {
  lessons: LearnLesson[]
  courseId: string
  currentLessonId: string
  nextLessonId: string | null
  completedLessonIds?: string[]
  watchProgressMap?: Record<string, number>
}

const typeIcons = {
  video: VideoIcon,
  live: WifiIcon,
  text: FileIcon,
}

/* ---- Equalizer bars (now-playing live-state indicator) ----
   Sanctioned live-state loop (06-motion): transform-only (scaleY), stilled
   under prefers-reduced-motion. */
function EqualizerIcon({ className }: { className?: string }) {
  const reduceMotion = useReducedMotion()
  return (
    <div className={cn("flex items-end gap-[2px] h-3.5 w-3.5", className)}>
      {[0, 0.2, 0.4].map((delay, i) => (
        <motion.div
          key={i}
          className="w-[3px] h-full rounded-sm bg-primary origin-bottom"
          animate={reduceMotion ? { scaleY: 0.7 } : { scaleY: [0.4, 1, 0.6, 0.9, 0.4] }}
          transition={reduceMotion ? { duration: 0 } : { duration: 1.2, repeat: Infinity, delay, ease: "easeInOut" }}
        />
      ))}
    </div>
  )
}

/* ---- Up-next indicator dot (static — no perpetual attention motion) ---- */
function NextDot() {
  return <div className="h-2 w-2 rounded-full bg-primary/60" />
}

export function MobileLessonList({
  lessons,
  courseId,
  currentLessonId,
  nextLessonId,
  completedLessonIds = [],
  watchProgressMap = {},
}: MobileLessonListProps) {
  return (
    <div className="space-y-0.5">
      {lessons.map((lesson, index) => {
        const isCurrent = lesson.id === currentLessonId
        const isUpNext = lesson.id === nextLessonId
        const isCompleted = completedLessonIds.includes(lesson.id)
        const watchPercent = watchProgressMap[lesson.id] ?? 0
        return (
          <Link
            key={lesson.id}
            href={`/dashboard/courses/${courseId}/learn/${lesson.id}`}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-14 transition-colors",
              isCurrent
                ? "bg-primary/10"
                : isUpNext
                  ? "bg-muted/50"
                  : "hover:bg-muted/50"
            )}
          >
            {/* Thumbnail with number overlay */}
            <div className="relative w-12 h-8 rounded-xs overflow-hidden shrink-0 bg-muted">
              {lesson.thumbnailUrl ? (
                <Image
                  src={lesson.thumbnailUrl}
                  alt={lesson.title}
                  fill
                  className="object-cover"
                  sizes="48px"
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center bg-muted">
                  <RenderIcon icon={typeIcons[lesson.type] || VideoIcon} 
                     
                    size={14} 
                    className="text-muted-foreground/50" />
                </div>
              )}
              {/* Small circle with number */}
              <div
                className={cn(
                  "absolute bottom-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold",
                  !lesson.locked && isCompleted && !isCurrent
                    ? "bg-success-solid text-white"
                    : !lesson.locked && isCurrent
                      ? "bg-primary text-primary-foreground"
                      : "bg-black/70 text-white"
                )}
              >
                {lesson.locked ? (
                  <LockIcon size={10} className="text-white" aria-label="Locked" />
                ) : isCompleted && !isCurrent ? (
                  <CheckIcon  size={10} className="text-white" />
                ) : (
                  index + 1
                )}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <p className={cn("truncate font-medium text-14", lesson.locked && "text-muted-foreground")}>{lesson.title}</p>
              <p className="text-[11px] text-muted-foreground capitalize">
                {lesson.type}
                {/* 2026-11-12: `duration` is whole minutes (LearnLesson) — a 45-minute lesson read "0:45". */}
                {/* {lesson.duration 
                  ? ` · ${Math.floor(lesson.duration / 60)}:${String(lesson.duration % 60).padStart(2, '0')}` 
                  : ""} */}
                {lesson.duration ? ` · ${lesson.duration} min` : ""}
                {watchPercent > 0 && !isCompleted && (
                  <span className="text-primary"> · {watchPercent}%</span>
                )}
              </p>
              {/* Watch progress bar */}
              {watchPercent > 0 && !isCompleted && (
                <div className="mt-1 h-1 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-[var(--ws-duration-standard)]"
                    style={{ width: `${watchPercent}%` }}
                  />
                </div>
              )}
            </div>
            <AnimatePresence mode="wait">
              {isCurrent ? (
                <motion.div
                  key="playing"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.2 }}
                  className="shrink-0"
                >
                  <EqualizerIcon />
                </motion.div>
              ) : isUpNext ? (
                <motion.div
                  key="next"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.2 }}
                  className="shrink-0"
                >
                  <NextDot />
                </motion.div>
              ) : (
                <motion.span
                  key="duration"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="text-[10px] text-muted-foreground tabular-nums shrink-0"
                >
                  {/* 2026-11-12: whole minutes, not m:ss. */}
                  {/* {lesson.duration 
                    ? `${Math.floor(lesson.duration / 60)}:${String(lesson.duration % 60).padStart(2, '0')}` 
                    : lesson.type} */}
                  {lesson.duration ? `${lesson.duration} min` : lesson.type}
                </motion.span>
              )}
            </AnimatePresence>
          </Link>
        )
      })}
    </div>
  )
}
