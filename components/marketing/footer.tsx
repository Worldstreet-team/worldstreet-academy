import Image from "next/image"
import Link from "next/link"
import { BrandLockup } from "@/components/shared/brand-lockup"
import { BRAND } from "@/lib/brand"
import { SoonChip } from "@/components/marketing/mobile-nav"
import { WORLDS } from "@/lib/institution"
import { MARKETPLACE_OPEN } from "@/lib/marketplace"

/**
 * The ecosystem's legal documents, published by the WorldStreet hub
 * (https://www.worldstreetgold.com/legal — "each one applies across all nine
 * platforms on a single login"). The Academy links them and keeps no copy of
 * its own. These are the hub footer's own hrefs, URL-encoded; if the hub
 * renames a file, update it here and in docs/launch-runbook.md §4.
 */
const LEGAL_LINKS = [
  { label: "Terms of Business", href: "https://www.worldstreetgold.com/legal-docs/WS%20Terms%20of%20Business.pdf" },
  { label: "Privacy Policy", href: "https://www.worldstreetgold.com/legal-docs/Privacy%20Policy.pdf" },
  { label: "Cookie Policy", href: "https://www.worldstreetgold.com/legal-docs/WS%20Cookie%20Policy%201.pdf" },
  { label: "All legal documents", href: "https://www.worldstreetgold.com/legal" },
] as const

export function Footer({ showFaculty }: { showFaculty: boolean }) {
  return (
    <footer className="border-t bg-muted/40">
      {/* The page body's width and gutter, so the lockup lines up with the navbar's. */}
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
          <div className="col-span-2 md:col-span-1">
            {/* The Academy lockup: green Academy mark 26px + "WorldStreet" + green app eyebrow. */}
            <Link href="/" className="flex items-center gap-2 mb-4">
              <BrandLockup alt="" />
            </Link>
            <p className="text-14 text-muted-foreground">
              {BRAND.tagline}
            </p>
            <p className="mt-2 text-14 font-semibold text-foreground">{BRAND.promise}</p>
          </div>
          <div>
            <h4 className="text-14 font-semibold mb-3">Academy</h4>
            <ul className="md:space-y-2">
              <li>
                <Link href="/academy" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  About the Academy
                </Link>
              </li>
              <li>
                <Link href="/schools" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  Schools
                </Link>
              </li>
              <li>
                <Link href="/programs" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  Programs
                </Link>
              </li>
              <li>
                <Link href="/calendar" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  Academic Calendar
                </Link>
              </li>
              <li>
                <Link href="/new-economy" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  New Economy
                </Link>
              </li>
              {/* The worlds not open yet (owner voice note, 2026-11-02): their Coming soon pages, with the chip */}
              {WORLDS.filter((world) => world.key !== "academy").map((world) => (
                <li key={world.key}>
                  <Link
                    href={world.href}
                    className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11"
                  >
                    {world.short}
                    {!world.open && <SoonChip />}
                  </Link>
                </li>
              ))}
              {/* Only when faculty exists (spec §10) — never a link to an empty page */}
              {showFaculty && (
                <li>
                  <Link href="/faculty" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                    Faculty
                  </Link>
                </li>
              )}
              <li>
                <Link href="/certification" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  Certification
                </Link>
              </li>
              <li>
                <Link href="/#faq" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  FAQ
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  My Learning
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h4 className="text-14 font-semibold mb-3">Work with us</h4>
            <ul className="md:space-y-2">
              <li>
                {/* Staff tutor vacancies (a job, interviewed and approved) — owner voice note, 2026-11-05.
                    Team, same day: "retain a 'Become an Instructor' section on the website". */}
                <Link
                  href="/careers#become-an-instructor"
                  className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11"
                >
                  Become an Instructor
                </Link>
              </li>
              <li>
                <Link href="/instructor/courses/new" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                  Create a Course
                </Link>
              </li>
              {MARKETPLACE_OPEN && (
                <li>
                  <Link href="/sell" className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11">
                    Sell your course
                  </Link>
                </li>
              )}
            </ul>
          </div>
          <div>
            <h4 className="text-14 font-semibold mb-3">Legal</h4>
            <ul className="md:space-y-2">
              {LEGAL_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-14 text-muted-foreground transition-colors hover:text-foreground max-md:min-h-11"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="mt-8 pt-8 border-t">
          <p className="flex items-center justify-center gap-2 text-14 text-muted-foreground">
            {/* The one gold on the site: WorldStreet's own small W (Owen, 2026-12-01 — gold is WorldStreet's only). */}
            <Image src="/worldstreet-logo/WorldStreet1.png" alt="" width={21} height={12} className="h-3 w-auto" />
            © 2026 WorldStreet. All rights reserved.
          </p>
          {/* The design system's licence asks for a visible credit (Joshua Miller, 7 Dec 2026). */}
          <p className="mt-2 text-center text-12 text-muted-foreground">
            Built with the{" "}
            <a
              href="https://worldstreet-ds.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 transition-colors hover:text-foreground"
            >
              WorldStreet design system
            </a>{" "}
            by Joshua Miller
          </p>
        </div>
      </div>
    </footer>
  )
}
