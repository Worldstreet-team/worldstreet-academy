import { SignIn } from "@clerk/nextjs"
import Link from "next/link"
import { redirect } from "next/navigation"

import { loginUrl, safeReturnPath } from "@/lib/auth/login-url"
import { BrandLockup } from "@/components/shared/brand-lockup"
import { BRAND } from "@/lib/brand"

const isLocalDev = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_")

type Search = { searchParams: Promise<{ redirect_url?: string | string[] }> }

/**
 * Local development only. People sign in only on the WorldStreet hub (owner,
 * 2026-11-03: they "should not be able to log in or register on the
 * academy"), so in production this page never renders Clerk's form: it sends
 * the visitor to the hub's sign-in, returning to the page they came from.
 */
export default async function LoginPage({ searchParams }: Search) {
  if (!isLocalDev) redirect(loginUrl(safeReturnPath((await searchParams).redirect_url)))
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4 py-12">
      {/* The Academy lockup above the form, as on the admin sign-in (Owen, 2026-12-01). */}
      <Link href="/" className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <BrandLockup alt={BRAND.name} />
      </Link>
      <SignIn
        forceRedirectUrl="/dashboard"
        signUpUrl="/register"
        appearance={{
          elements: {
            rootBox: "mx-auto",
            card: "shadow-none border border-border rounded-[20px]",
            headerTitle: "text-foreground",
            headerSubtitle: "text-muted-foreground",
            socialButtonsBlockButton: "border-border",
            formButtonPrimary: "bg-primary hover:bg-primary/90",
          },
        }}
      />
    </div>
  )
}
