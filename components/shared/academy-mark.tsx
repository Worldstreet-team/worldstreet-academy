import { AcademyLogo } from "@/components/shared/academy-logo"

/**
 * The Academy mark on its own — what stands in for an instructor's avatar
 * while people are hidden from the public site (FACULTY_PUBLIC in
 * lib/faculty.ts). Decorative: the credit beside it carries the words.
 * The green Academy mark since 2026-12-01 (was the gold wsa-mark).
 */
export function AcademyMark({ size, className }: { size: number; className?: string }) {
  return <AcademyLogo variant="tile" size={size} className={className} />
}
