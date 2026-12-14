import { notFound } from "next/navigation"
import { getCachedUser } from "@/lib/auth/cached"
import { isSuperAdmin } from "@/lib/admin-levels"

/**
 * /admin/payments/* — what people paid, super admins only (Owen, 2026-12-14).
 * Regular admins get a 404, like /admin/team, and see headcounts on the
 * overview instead. The actions re-check with requireSuperAdmin: this gate is
 * UX, not the security boundary.
 */
export default async function PaymentsLayout({ children }: { children: React.ReactNode }) {
  const user = await getCachedUser()
  if (!user || !isSuperAdmin(user)) notFound()
  return children
}
