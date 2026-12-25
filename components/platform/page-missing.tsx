import { Topbar } from "@/components/platform/topbar"
import { EmptyState } from "@/components/shared/empty-state"

/**
 * What a dashboard page shows instead of calling `notFound()`. Under the
 * dashboard layout a `notFound()` crashes the whole page in the browser
 * ("Rendered more hooks", React #310; seen on staging 2026-12-25), so the page
 * renders this and stays inside the dashboard.
 */
export function PageMissing({
  title = "This page isn't available",
  description = "It may have moved, or your account can't open it.",
}: {
  title?: string
  description?: string
}) {
  return (
    <>
      <Topbar title="Not available" />
      <div className="flex flex-1 items-center justify-center px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8">
        <EmptyState title={title} description={description} actionLabel="Back to my dashboard" actionHref="/dashboard" />
      </div>
    </>
  )
}
