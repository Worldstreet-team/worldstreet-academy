"use client"
import { DownloadIcon, GraduationCapIcon, MoreHorizontal, UserPlusIcon, XIcon } from "@/components/icons"

import * as React from "react"
import { Suspense } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import { PageHeader } from "@/components/shared/page-header"
import { RadialProgress } from "@/components/ui/radial-progress"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  adminListEnrollments,
  adminSetEnrollmentStatus,
  adminSetEnrollmentPackage,
  adminExportEnrollments,
} from "@/lib/actions/admin-enrollments"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { useUser } from "@/components/providers/user-provider"
import { isSuperAdmin } from "@/lib/admin-levels"
import {
  formatDate,
  StatusBadge,
  FilterChips,
  Pagination,
} from "@/components/admin/shared"
import { PACKAGE_KEYS, PACKAGE_LABEL } from "@/lib/entitlements"
import type { PackageKey } from "@/lib/db/models"


const ENROLLMENT_FILTERS = [
  { value: "all", label: "All" },
  { value: "pre_enrolled", label: "Pre-enrolled" },
  { value: "active", label: "Active" },
  { value: "completed", label: "Completed" },
  { value: "suspended", label: "Suspended" },
  { value: "cancelled", label: "Cancelled" },
  { value: "refunded", label: "Refunded" },
]

const PAYMENT_FILTERS = [
  { value: "all", label: "Any payment" },
  { value: "successful", label: "Successful" },
  { value: "pending", label: "Pending" },
  { value: "not_required", label: "Not required" },
  { value: "refunded", label: "Refunded" },
]

const PACKAGE_FILTERS = [
  { value: "all", label: "Any plan" },
  { value: "none", label: "No plan" },
  ...PACKAGE_KEYS.map((key) => ({ value: key, label: PACKAGE_LABEL[key] })),
]

function AdminEnrollmentsInner() {
  const queryClient = useQueryClient()
  // Access without a WorldStreet payment (an outside payment, a plan change) is
  // the super admin's alone (CTO, 2026-11-08); regular admins don't see those controls.
  const superAdmin = isSuperAdmin(useUser())
  const searchParams = useSearchParams()
  const courseId = searchParams.get("course") ?? undefined

  const [status, setStatus] = React.useState("all")
  const [payment, setPayment] = React.useState("all")
  const [pkgFilter, setPkgFilter] = React.useState("all")
  const [packageTarget, setPackageTarget] = React.useState<{
    id: string
    name: string
    current: PackageKey | null
    options: { key: PackageKey; name: string }[]
  } | null>(null)
  const [packageChoice, setPackageChoice] = React.useState<PackageKey | null>(null)
  const [search, setSearch] = React.useState("")
  const [debouncedSearch, setDebouncedSearch] = React.useState("")
  const [page, setPage] = React.useState(1)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [cancelTarget, setCancelTarget] = React.useState<{ id: string; name: string } | null>(null)
  const [exporting, setExporting] = React.useState(false)

  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350)
    return () => clearTimeout(t)
  }, [search])

  const filters = {
    course: courseId,
    status,
    payment,
    package: pkgFilter,
    search: debouncedSearch || undefined,
    page,
  }

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminEnrollments(filters),
    queryFn: () => adminListEnrollments(filters),
  })

  const setEnrollmentStatus = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "suspend" | "cancel" | "restore" }) =>
      adminSetEnrollmentStatus(id, action),
    onSuccess: (res) => {
      setActionError(res.success ? null : (res.error ?? "Failed"))
      if (res.success) setCancelTarget(null)
      queryClient.invalidateQueries({ queryKey: ["admin", "enrollments"] })
    },
  })

  const setEnrollmentPackage = useMutation({
    mutationFn: ({ id, key }: { id: string; key: PackageKey }) => adminSetEnrollmentPackage(id, key),
    onSuccess: (res) => {
      setActionError(res.success ? null : (res.error ?? "Failed"))
      if (res.success) setPackageTarget(null)
      queryClient.invalidateQueries({ queryKey: ["admin", "enrollments"] })
    },
  })

  async function exportCsv() {
    setExporting(true)
    try {
      const res = await adminExportEnrollments({
        course: courseId,
        status,
        payment,
        package: pkgFilter,
        search: debouncedSearch || undefined,
      })
      if (!res.success || !res.csv) {
        setActionError(res.error ?? "Export failed")
        return
      }
      // 2026-11-12: a byte-order mark, so Excel reads names with accents (Yoruba ọ, ẹ, ṣ) as UTF-8.
      // const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8" })
      const blob = new Blob(["﻿", res.csv], { type: "text/csv;charset=utf-8" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `enrollments-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <Topbar variant="admin" />
      {/* 2026-11-12: the bottom padding clears the phone nav and the home indicator, like the other admin pages. Was: px-6 pb-24 */}
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
          <PageHeader
            title="Enrollments"
            subline={
              data?.courseTitle
                ? `${data.total.toLocaleString()} enrollments · ${data.courseTitle}`
                : data
                  ? `${data.total.toLocaleString()} enrollments`
                  : "Who is taking what, and how it was paid."
            }
            action={
              <div className="flex flex-wrap items-center gap-2">
                {superAdmin && (
                  <Button size="sm" render={<Link href="/admin/enrollments/add" />}>
                    <UserPlusIcon size={14} />
                    Add paid learners
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={exportCsv} disabled={exporting}>
                  <DownloadIcon size={14} />
                  {exporting ? "Exporting…" : "Export CSV"}
                </Button>
              </div>
            }
          />

          {courseId && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              Filtered to one course.
              <Button
                variant="ghost"
                size="xs"
                render={<Link href="/admin/enrollments" />}
              >
                <XIcon size={12} />
                Clear
              </Button>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center gap-3 flex-wrap">
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Search name or email…"
                className="max-w-xs h-10 text-sm"
              />
              <FilterChips
                value={payment}
                onChange={(v) => {
                  setPayment(v)
                  setPage(1)
                }}
                options={PAYMENT_FILTERS}
              />
            </div>
            <FilterChips
              value={status}
              onChange={(v) => {
                setStatus(v)
                setPage(1)
              }}
              options={ENROLLMENT_FILTERS}
            />
            <FilterChips
              value={pkgFilter}
              onChange={(v) => {
                setPkgFilter(v)
                setPage(1)
              }}
              options={PACKAGE_FILTERS}
            />
          </div>

          {actionError && <p className="text-xs text-ws-danger">{actionError}</p>}

          {isLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-14 rounded-lg" />
              ))}
            </div>
          ) : !data || data.enrollments.length === 0 ? (
            <EmptyState
              icon={GraduationCapIcon}
              title="No enrollments"
              description="No enrollments match this filter."
            />
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border border-ws-hairline">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Customer</TableHead>
                      <TableHead>Course</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead>Enrolled</TableHead>
                      <TableHead>Progress</TableHead>
                      <TableHead>Mastery</TableHead>
                      <TableHead aria-label="Actions" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.enrollments.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell>
                          <p className="text-sm font-medium">{e.customerName}</p>
                          <p className="text-xs text-muted-foreground">{e.customerEmail}</p>
                        </TableCell>
                        <TableCell>
                          <Link
                            href={`/admin/enrollments?course=${e.courseId}`}
                            className="text-sm hover:underline"
                          >
                            {e.courseTitle}
                          </Link>
                          <p className="text-[10px] text-muted-foreground capitalize">
                            {e.courseAvailability.replace(/_/g, " ")}
                          </p>
                        </TableCell>
                        <TableCell>
                          {e.packageKey ? (
                            <>
                              <p className="text-sm">{e.packageName ?? PACKAGE_LABEL[e.packageKey]}</p>
                              <p className="text-[10px] text-muted-foreground">{PACKAGE_LABEL[e.packageKey]}</p>
                            </>
                          ) : (
                            <p className="text-xs text-muted-foreground">—</p>
                          )}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={e.status} />
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={e.payment} />
                          {e.pricePaid > 0 && (
                            <p className="text-[10px] text-muted-foreground mt-0.5">
                              ${e.pricePaid.toFixed(2)}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {formatDate(e.enrolledAt)}
                          {e.cohortName && <p className="text-[10px]">{e.cohortName}</p>}
                          {e.completedAt && (
                            <p className="text-[10px]">done {formatDate(e.completedAt)}</p>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1.5">
                            <RadialProgress value={e.progress} size={22} strokeWidth={3} />
                            <span className="text-xs text-muted-foreground">{e.progress}%</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          {e.mastery !== null ? (
                            <span className="text-xs tabular-nums">{e.mastery}</span>
                          ) : (
                            <span className="text-xs tabular-nums text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button variant="ghost" size="icon-sm" aria-label="Enrollment actions" />
                              }
                            >
                              <MoreHorizontal size={16} strokeWidth={2} />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-40">
                              {/* 2026-11-12: a refunded seat is changed in Payments, never here (a cancel then a restore reopened it). */}
                              {e.status !== "suspended" && e.status !== "cancelled" && e.status !== "refunded" && (
                                <DropdownMenuItem
                                  disabled={setEnrollmentStatus.isPending}
                                  onClick={() =>
                                    setEnrollmentStatus.mutate({ id: e.id, action: "suspend" })
                                  }
                                >
                                  Suspend
                                </DropdownMenuItem>
                              )}
                              {(e.status === "suspended" || e.status === "cancelled") && (
                                <DropdownMenuItem
                                  disabled={setEnrollmentStatus.isPending}
                                  onClick={() =>
                                    setEnrollmentStatus.mutate({ id: e.id, action: "restore" })
                                  }
                                >
                                  Restore
                                </DropdownMenuItem>
                              )}
                              {superAdmin && e.coursePackages.length > 0 && (e.status === "active" || e.status === "completed") && (
                                <DropdownMenuItem
                                  onClick={() => {
                                    setActionError(null)
                                    setPackageChoice(e.packageKey)
                                    setPackageTarget({
                                      id: e.id,
                                      name: e.customerName,
                                      current: e.packageKey,
                                      options: e.coursePackages,
                                    })
                                  }}
                                >
                                  {/* 2026-11-12: "plan", as in the dialog and the filters. Was: Change package… */}
                                  Change plan…
                                </DropdownMenuItem>
                              )}
                              {e.status !== "cancelled" && e.status !== "refunded" && (
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() => {
                                    setActionError(null)
                                    setCancelTarget({ id: e.id, name: e.customerName })
                                  }}
                                >
                                  Cancel enrollment
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Pagination page={data.page} pageCount={data.pageCount} onPageChange={setPage} />
            </>
          )}
        </div>
      </div>

      <Dialog open={!!cancelTarget} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel {cancelTarget?.name}&rsquo;s enrollment?</DialogTitle>
            <DialogDescription>
              The customer loses access to the course. This does not refund any
              payment — refunds live in Payments, where the money trail is.
            </DialogDescription>
          </DialogHeader>
          {/* 2026-11-12: a refusal (your own seat, say) showed only behind this dialog. */}
          {actionError && <p className="text-xs text-ws-danger">{actionError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setCancelTarget(null)}>
              Keep enrollment
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={setEnrollmentStatus.isPending}
              onClick={() => {
                if (cancelTarget) {
                  setEnrollmentStatus.mutate({ id: cancelTarget.id, action: "cancel" })
                }
              }}
            >
              {setEnrollmentStatus.isPending ? "Cancelling…" : "Cancel enrollment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!packageTarget} onOpenChange={(open) => !open && setPackageTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change {packageTarget?.name}&rsquo;s plan</DialogTitle>
            <DialogDescription>
              Moves this enrollment&rsquo;s access to another plan. No money moves — charges and
              refunds live in Payments. The change is recorded in the payment log.
            </DialogDescription>
          </DialogHeader>
          <Select
            items={(packageTarget?.options ?? []).map((o) => ({
              value: o.key,
              label: `${PACKAGE_LABEL[o.key]} · ${o.name}`,
            }))}
            value={packageChoice}
            onValueChange={(v) => setPackageChoice((v as PackageKey | null) ?? null)}
          >
            <SelectTrigger className="w-full" aria-label="Plan">
              <SelectValue placeholder="Choose a plan" />
            </SelectTrigger>
            <SelectContent>
              {(packageTarget?.options ?? []).map((o) => (
                <SelectItem key={o.key} value={o.key}>
                  {PACKAGE_LABEL[o.key]} · {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {actionError && <p className="text-xs text-ws-danger">{actionError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPackageTarget(null)}>
              Keep plan
            </Button>
            <Button
              size="sm"
              disabled={
                !packageChoice || packageChoice === packageTarget?.current || setEnrollmentPackage.isPending
              }
              onClick={() => {
                if (packageTarget && packageChoice) {
                  setEnrollmentPackage.mutate({ id: packageTarget.id, key: packageChoice })
                }
              }}
            >
              {setEnrollmentPackage.isPending ? "Saving…" : "Change plan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export default function AdminEnrollmentsPage() {
  // useSearchParams needs a Suspense boundary in the app router.
  return (
    <Suspense fallback={null}>
      <AdminEnrollmentsInner />
    </Suspense>
  )
}
