"use client"

import Image from "next/image"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { BrandLockup } from "@/components/shared/brand-lockup"
import { PlatformDots } from "@/components/marketing/platform-dots"
import { BRAND } from "@/lib/brand"

/** `bare`: inside the marketing layout (app/(marketing)/not-found.tsx), whose navbar already carries the lockup. */
export default function NotFound({ bare = false }: { bare?: boolean }) {
  return (
    <div className={bare ? "flex flex-col py-16" : "min-h-dvh flex flex-col bg-background"}>
      {/* Logo at top left */}
      {!bare && (
        <header className="flex items-center justify-between p-6">
          <Link href="/" className="flex items-center gap-2 w-fit">
            {/* 2026-11-12: the brand lockup, never a typed-letter "W" tile (CLAUDE.md, brand lockup). Was:
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground font-semibold text-14">
              W
            </div>
            <span className="text-16 font-semibold tracking-tight">
              World<span className="text-primary">Street</span>
            </span> */}
            <BrandLockup alt={BRAND.name} />
          </Link>
          <PlatformDots current="academy" className="text-fg-muted" />
        </header>
      )}

      {/* Main content centered */}
      <div className={bare ? "flex flex-col items-center justify-center px-4" : "flex-1 flex flex-col items-center justify-center px-4 pb-20"}>
        <div className="max-w-md w-full text-center space-y-8">
          {/* Illustration */}
          <div className="w-64 h-64 mx-auto">
            <Image
              src="/user/dashboard/unauthorized-illustration.png"
              alt="Page not found"
              width={256}
              height={256}
              className="w-full h-auto"
              priority
            />
          </div>

          {/* Header and Tagline */}
          <div className="space-y-3">
            <h1 className="text-24 font-semibold">Oops! Lost in Space</h1>
            <p className="text-muted-foreground text-14">
              This page doesn&apos;t exist. Let&apos;s get you back on track.
            </p>
          </div>

          {/* CTA */}
          {/* 2026-11-12: a wrong Academy link (an old program, a typo) keeps the visitor on
              the Academy instead of sending them to the hub. Was:
          <div className="pt-2">
            <Button
              size="lg"
              className="w-full"
              render={<a href="https://worldstreetgold.com" />}
            >
              Go to WorldStreetGold.com
            </Button>
          </div> */}
          <div className="flex flex-col gap-2 pt-2">
            <Button size="lg" className="w-full" render={<Link href="/schools" />}>
              Explore the schools
            </Button>
            <Button size="lg" variant="outline" className="w-full" render={<Link href="/" />}>
              Back to the Academy
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
