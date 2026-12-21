"use client"

import { useRouter } from "next/navigation"
import { useTransition, useEffect, useState } from "react"
import { VideoPlayer } from "@/components/learn/video-player"
import { markLessonComplete } from "@/lib/actions/student"
import { getLessonWatchProgress } from "@/lib/actions/watch-progress"
import { useInvalidateEnrollments } from "@/lib/hooks/queries/use-enrollments"

type Lesson = {
  id: string
  title: string
  duration: number | null
  type: string
}

type LessonVideoPlayerProps = {
  src: string
  courseId: string
  lessonId: string
  currentTitle: string
  nextLesson: Lesson | null
  /** False for course staff previewing (no enrollment), who have no progress to save. */
  canComplete: boolean
}

export function LessonVideoPlayer({
  src,
  courseId,
  lessonId,
  currentTitle,
  nextLesson,
  canComplete,
}: LessonVideoPlayerProps) {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const invalidateEnrollments = useInvalidateEnrollments()
  const [initialTime, setInitialTime] = useState<number | undefined>(undefined)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Fetch saved watch position on mount
  useEffect(() => {
    getLessonWatchProgress(lessonId)
      .then((progress) => {
        // 2026-11-12: a video watched to its last seconds starts again from the
        // top — resuming there ended it at once and auto-advanced the learner.
        // if (progress && progress.currentTime > 0) {
        if (progress && progress.currentTime > 0 && progress.duration - progress.currentTime > 15) {
          setInitialTime(progress.currentTime)
        }
      })
      // No saved position (offline, a tab left open across a deploy): play from the start.
      .catch(() => {})
  }, [lessonId])
  
  const handleComplete = () => {
    startTransition(async () => {
      // 2026-11-12: a thrown call reached the error boundary mid-lesson.
      // A refusal or a dropped request used to vanish, so the lesson stayed unfinished
      // with no word to the learner. Try once more, then say so.
      setSaveError(null)
      let saved = false
      let reason: string | undefined
      for (let attempt = 0; attempt < 2 && !saved; attempt++) {
        try {
          const res = await markLessonComplete(courseId, lessonId)
          saved = res.success
          reason = res.error
        } catch {
          saved = false
          reason = undefined
        }
      }
      if (!saved) {
        setSaveError(reason ?? "We couldn't save this lesson as finished. Reload the page and finish the lesson again.")
        return
      }
      void invalidateEnrollments()
      router.refresh()
    })
  }

  return (
    <>
      <VideoPlayer
        src={src}
        courseId={courseId}
        lessonId={lessonId}
        currentTitle={currentTitle}
        nextLesson={nextLesson}
        onComplete={canComplete ? handleComplete : undefined}
        initialTime={initialTime}
      />
      {saveError && (
        <p role="alert" className="mt-3 text-sm text-ws-danger">
          {saveError}
        </p>
      )}
    </>
  )
}
