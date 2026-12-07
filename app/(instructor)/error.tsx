"use client"
import { RotateCcw } from "@/components/icons"



/** Error boundary for the instructor portal — ws-styled, with retry. */
export default function InstructorError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-24">
      <div className="w-full max-w-md rounded-lg border border-line-subtle bg-surface-elevated p-8 text-center">
        <h2 className="font-display text-20 font-semibold text-fg">
          Something went wrong
        </h2>
        <p className="mt-2 text-14 leading-[1.625] text-fg-muted">
          The instructor portal hit an unexpected error. Try again — if it keeps
          happening, reload the page.
        </p>
        {error.digest && (
          <p className="mt-2 text-[11px] tabular-nums text-fg-muted">
            Ref: {error.digest}
          </p>
        )}
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-full bg-brand-solid px-5 text-14 font-semibold text-brand-on-solid transition-opacity duration-[var(--ws-duration-fast)] hover:opacity-90"
        >
          <RotateCcw size={16} strokeWidth={2} />
          Try again
        </button>
      </div>
    </div>
  )
}
