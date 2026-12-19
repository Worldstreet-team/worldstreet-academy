import { notFound } from "next/navigation"
import { getCachedUser } from "@/lib/auth/cached"
import { isSuperAdmin } from "@/lib/admin-levels"

/**
 * /admin/events: the platform's error and warning log, super admins only.
 * Regular admins get a 404. The action re-checks with requireSuperAdmin: this
 * gate is UX, not the security boundary.
 */
export default async function EventsLayout({ children }: { children: React.ReactNode }) {
  const user = await getCachedUser()
  if (!user || !isSuperAdmin(user)) notFound()
  return children
}
