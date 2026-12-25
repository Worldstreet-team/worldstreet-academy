import type { Metadata } from "next"
import { PageMissing } from "@/components/platform/page-missing"
import { Topbar } from "@/components/platform/topbar"
import { StatTile } from "@/components/shared/stat-tile"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader } from "@/components/ui/system"
import { getFacultyView } from "@/lib/actions/faculty-admin"

export const metadata: Metadata = {
  title: "My faculty",
  robots: { index: false, follow: false },
}

function money(minor: number): string {
  return `$${(minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function day(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

/**
 * `/dashboard/faculty` (Mr Greg, 2026-12-24): a faculty admin's own programs,
 * students and payments. Anyone who isn't one sees "not available"; the action re-checks
 * and filters every read by the programs on their account.
 */
export default async function FacultyPage() {
  const res = await getFacultyView()
  if (!res.success) return <PageMissing />
  const { programs, students } = res.data
  const studentCount = programs.reduce((t, p) => t + p.students, 0)

  const platform = programs.reduce((t, p) => t + p.platformMinor, 0)
  const outside = programs.reduce((t, p) => t + p.outsideMinor, 0)
  const platformCount = programs.reduce((t, p) => t + p.platformCount, 0)
  const outsideCount = programs.reduce((t, p) => t + p.outsideCount, 0)

  return (
    <>
      <Topbar title="My faculty" breadcrumbOverrides={{ faculty: "My faculty" }} />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 sm:px-6 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
          <PageHeader
            title="My faculty"
            subtitle={`You are a faculty admin of ${programs.length === 1 ? "this program" : `these ${programs.length} programs`}. Only their students and payments show here.`}
          />

          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile size="lg" label="Students" value={studentCount.toLocaleString("en-US")} context="In your programs now" />
            <StatTile
              size="lg"
              label="Paid on the platform"
              value={money(platform)}
              context={`${platformCount} ${platformCount === 1 ? "payment" : "payments"} taken from WorldStreet wallets`}
            />
            <StatTile
              size="lg"
              label="Paid outside the platform"
              value={money(outside)}
              context={`${outsideCount} ${outsideCount === 1 ? "payment" : "payments"} an admin recorded. The platform never held this money.`}
            />
          </div>

          <section>
            <h2 className="text-base font-semibold">Your programs</h2>
            <div className="mt-3 overflow-x-auto rounded-lg border border-ws-hairline bg-ws-surface">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Program</TableHead>
                    <TableHead className="text-right">Students</TableHead>
                    <TableHead className="text-right">On the platform</TableHead>
                    <TableHead className="text-right">Outside</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {programs.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="font-medium">{p.title}</TableCell>
                      <TableCell className="text-right tabular-nums">{p.students}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.platformMinor)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(p.outsideMinor)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>

          <section>
            <h2 className="text-base font-semibold">Students and payments · {students.length}</h2>
            {students.length === 0 ? (
              <p className="mt-3 text-sm text-ws-muted">No students in your programs yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto rounded-lg border border-ws-hairline bg-ws-surface">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Student</TableHead>
                      <TableHead>Program</TableHead>
                      <TableHead>How they paid</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead>Counted from</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {students.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>
                          <p className="font-medium">{s.name}</p>
                          {s.placeNote && <p className="text-xs text-ws-danger">{s.placeNote}</p>}
                          <p className="text-xs text-ws-muted">{s.email}</p>
                        </TableCell>
                        <TableCell>
                          <p>{s.programTitle}</p>
                          {s.plan && <p className="text-xs capitalize text-ws-muted">{s.plan}</p>}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-ws-muted">
                          {s.channel === "platform"
                            ? "On the platform"
                            : s.channel === "outside"
                              ? "Outside"
                              : s.channel === "both"
                                ? "Platform and outside"
                                : "No payment recorded"}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {s.paidMinor ? money(s.paidMinor) : ""}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-ws-muted">
                          {s.paidOn ? day(s.paidOn) : `Joined ${day(s.joinedAt)}`}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  )
}
