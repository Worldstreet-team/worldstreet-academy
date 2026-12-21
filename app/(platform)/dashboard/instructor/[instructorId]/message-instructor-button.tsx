"use client"
import { MessageSquareIcon } from "@/components/icons"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { getOrCreateConversation } from "@/lib/actions/messages"

interface MessageInstructorButtonProps {
  instructorId: string
  /** Button text — the dashboard says "Message" or "Message your mentor". */
  label?: string
  /** "outline" where a gold button would compete with the page's primary CTA. */
  variant?: "default" | "outline"
  /** Accessible name when several Message buttons share a page ("Message Sarah Chen"). */
  ariaLabel?: string
}

export function MessageInstructorButton({
  instructorId,
  label = "Message Instructor",
  variant = "default",
  ariaLabel,
}: MessageInstructorButtonProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const handleMessage = () => {
    setError(null)
    startTransition(async () => {
      try {
        const result = await getOrCreateConversation(instructorId)
        if (result.success && result.conversationId) {
          router.push(`/dashboard/messages?c=${result.conversationId}`)
        } else {
          setError(result.error ?? "Couldn't open a conversation")
        }
      } catch {
        setError("We couldn't reach the server. Check your connection and try again.")
      }
    })
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant={variant}
        size="sm"
        className="gap-1.5"
        onClick={handleMessage}
        disabled={isPending}
        aria-label={ariaLabel}
      >
        <MessageSquareIcon  size={14} />
        {isPending ? "Opening..." : label}
      </Button>
      {error && <p className="text-[11px] text-ws-danger">{error}</p>}
    </div>
  )
}
