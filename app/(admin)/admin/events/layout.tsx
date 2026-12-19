import { cookies } from "next/headers"
import { notFound } from "next/navigation"
import { getCachedUser } from "@/lib/auth/cached"
import { isSuperAdmin } from "@/lib/admin-levels"
import { EVENT_LOG_COOKIE, isEventLogKey } from "@/lib/events"
import { unlockEventLog } from "@/lib/actions/admin-events"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

/**
 * /admin/events: the platform's error and warning log. Not an admin screen:
 * it has no menu link and opens only with the private event log key, kept in
 * a cookie after the first entry. The action re-checks both; this gate is UX.
 */
export default async function EventsLayout({ children }: { children: React.ReactNode }) {
  const user = await getCachedUser()
  if (!user || !isSuperAdmin(user)) notFound()
  if (isEventLogKey((await cookies()).get(EVENT_LOG_COOKIE)?.value)) return children
  return (
    <form action={unlockEventLog} className="mx-auto flex w-full max-w-sm flex-col gap-3 px-4 py-16">
      <Label htmlFor="event-log-key">Private key</Label>
      <Input id="event-log-key" name="key" type="password" autoComplete="off" required />
      <Button type="submit" className="h-11 w-full">
        Open
      </Button>
    </form>
  )
}
