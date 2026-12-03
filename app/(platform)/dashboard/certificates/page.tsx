import { ArrowRightIcon, ChevronRightIcon } from "@/components/icons"
import Link from "next/link"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Topbar } from "@/components/platform/topbar"
import { fetchMyCertificates } from "@/lib/actions/certificates"
import { CERT_TIER_LABEL } from "@/lib/certificate-tier"
import { EmptyState } from "@/components/shared/empty-state"
import { ArtCertificate, SealRosette } from "@/components/shared/illustrations"
import { PageHeader } from "@/components/shared/page-header"
import { CardShell } from "@/components/ui/system"


export default async function CertificatesPage() {
  const certificates = await fetchMyCertificates()

  return (
    <>
      <Topbar title="My Certificates" />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:px-8 md:pb-12 md:pt-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8">
          <PageHeader
            title="Certificates"
            subline={
              certificates.length > 0
                ? `${certificates.length} ${certificates.length === 1 ? "credential" : "credentials"} earned by completing courses.`
                : "Credentials you earn by completing courses live here."
            }
            action={
              <Link
                href="/certification"
                className="inline-flex min-h-11 items-center gap-1 text-[13px] font-medium text-ws-muted hover:text-ws-primary"
              >
                How certification works
                <ArrowRightIcon size={14} />
              </Link>
            }
          />

          {certificates.length === 0 ? (
            <CardShell>
              <EmptyState
                art={<ArtCertificate />}
                title="No certificates yet"
                description="Finish a course and pass the exam to earn your first certificate."
                actionLabel="Browse programs"
                actionHref="/dashboard/courses"
              />
            </CardShell>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {certificates.map((cert) => {
                const completedDate = new Date(cert.completedAt).toLocaleDateString("en-US", {
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                  // UTC — the same day the certificate and /verify print.
                  timeZone: "UTC",
                })

                return (
                  <Link
                    key={cert.id}
                    href={`/dashboard/courses/${cert.courseId}/certificate`}
                    className="group flex h-full flex-col rounded-card border border-border bg-card p-5 transition-colors duration-[var(--ws-motion-fast)] hover:bg-accent/40 dark:border-transparent"
                  >
                    <SealRosette className="h-10 w-10" />

                    <p className="mt-4 text-[11px] font-medium uppercase tracking-[0.1em] text-ws-subtle">
                      {CERT_TIER_LABEL[cert.tier]}
                    </p>
                    <h3 className="mt-1.5 line-clamp-2 font-display text-[17px] font-semibold leading-snug tracking-[-0.01em] text-ws-primary">
                      {cert.courseTitle}
                    </h3>

                    <div className="mb-5 mt-2.5 flex items-center gap-2">
                      <Avatar size="sm">
                        {cert.instructorAvatarUrl && (
                          <AvatarImage src={cert.instructorAvatarUrl} alt={cert.instructorName} />
                        )}
                        <AvatarFallback>
                          {cert.instructorName.split(" ").map((n) => n[0]).join("")}
                        </AvatarFallback>
                      </Avatar>
                      <span className="truncate text-[13px] text-ws-muted">
                        {cert.instructorName}
                      </span>
                    </div>

                    {cert.next && (
                      <div className="mb-5">
                        <p className="text-[11px] font-medium uppercase tracking-[0.1em] text-ws-subtle">
                          {`Next · ${CERT_TIER_LABEL[cert.next.tier]}`}
                        </p>
                        <ul className="mt-1.5 space-y-1 text-[13px] tabular-nums text-ws-muted">
                          {cert.next.needs.map((need) => (
                            <li key={need}>{need}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="mt-auto flex items-center justify-between border-t border-border/60 pt-3">
                      <span className="text-[13px] tabular-nums text-ws-muted">
                        Completed {completedDate}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[13px] font-medium text-ws-muted transition-colors duration-[var(--ws-motion-fast)] group-hover:text-ws-primary">
                        View
                        <ChevronRightIcon  size={14} />
                      </span>
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
