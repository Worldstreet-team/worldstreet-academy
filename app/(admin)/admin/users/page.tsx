"use client"
import { DownloadIcon, UserRoundPenIcon, UsersIcon } from "@/components/icons"

import * as React from "react"
import Link from "next/link"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Topbar } from "@/components/platform/topbar"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/shared/empty-state"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PageHeader } from "@/components/shared/page-header"
import { StatTile } from "@/components/shared/stat-tile"
import {
  adminListUsers,
  adminGetUserDetail,
  adminUpdateUserRole,
  type AdminUserRow,
} from "@/lib/actions/admin-users"
import { queryKeys } from "@/lib/hooks/queries/keys"
import { formatDate, StatusBadge, FilterChips, Pagination } from "@/components/admin/shared"
import { useUser } from "@/components/providers/user-provider"
import { isSuperAdmin } from "@/lib/admin-levels"
import { FacultyProfileDialog } from "@/components/admin/faculty-profile-dialog"

import { exportInterestedLearnersCsv, type LeadCounts } from "@/lib/actions/admin-leads"

type RoleFilter = "all" | "USER" | "INSTRUCTOR" | "ADMIN"
type Role = "USER" | "INSTRUCTOR" | "ADMIN"

export default function AdminUsersPage() {
  const me = useUser()
  const superMe = isSuperAdmin(me)
  const queryClient = useQueryClient()
  const [role, setRole] = React.useState<RoleFilter>("all")
  const [search, setSearch] = React.useState("")
  const [debouncedSearch, setDebouncedSearch] = React.useState("")
  const [page, setPage] = React.useState(1)
  const [selected, setSelected] = React.useState<AdminUserRow | null>(null)
  const [pendingRole, setPendingRole] = React.useState<Role | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [facultyUserId, setFacultyUserId] = React.useState<string | null>(null)
  const [exporting, setExporting] = React.useState(false)
  const [leadCounts, setLeadCounts] = React.useState<LeadCounts | null>(null)
  const [exportError, setExportError] = React.useState<string | null>(null)

  async function exportLeads() {
    setExporting(true)
    setExportError(null)
    try {
      const res = await exportInterestedLearnersCsv()
      if (!res.success) {
        setExportError(res.error)
        return
      }
      // 2026-11-12: a byte-order mark, so Excel reads names with accents (Yoruba ọ, ẹ, ṣ) as UTF-8.
      // const blob = new Blob([res.data.csv], { type: "text/csv;charset=utf-8" })
      const blob = new Blob(["﻿", res.data.csv], { type: "text/csv;charset=utf-8" })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `interested-learners-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
      setLeadCounts(res.data.counts)
    } finally {
      setExporting(false)
    }
  }

  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350)
    return () => clearTimeout(t)
  }, [search])

  const filters = {
    role: role === "all" ? undefined : role,
    search: debouncedSearch || undefined,
    page,
  }

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.adminUsers(filters),
    queryFn: () => adminListUsers(filters),
  })

  const { data: detail } = useQuery({
    queryKey: selected ? queryKeys.adminUserDetail(selected.id) : ["admin", "user", "none"],
    queryFn: () => (selected ? adminGetUserDetail(selected.id) : null),
    enabled: !!selected,
  })

  const roleMutation = useMutation({
    mutationFn: ({ userId, newRole }: { userId: string; newRole: Role }) =>
      adminUpdateUserRole(userId, newRole),
    onSuccess: (res, vars) => {
      if (!res.success) {
        setActionError(res.error ?? "Failed to update role")
      } else {
        setActionError(null)
        setPendingRole(null)
        // Only reflect the new role locally once the server confirmed it.
        setSelected((prev) =>
          prev && prev.id === vars.userId ? { ...prev, role: vars.newRole, adminLevel: vars.newRole === "ADMIN" ? prev.adminLevel : null } : prev
        )
        queryClient.invalidateQueries({ queryKey: ["admin", "users"] })
        queryClient.invalidateQueries({ queryKey: queryKeys.adminUserDetail(vars.userId) })
      }
    },
  })

  return (
    <>
      <Topbar variant="admin" />
      <div className="flex-1 px-4 sm:px-6 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-8 md:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto w-full max-w-7xl space-y-8">
        <PageHeader
          title="Users"
          subline={data ? `${data.total.toLocaleString()} accounts` : "Search and manage accounts."}
          action={
            <Button size="sm" variant="outline" onClick={exportLeads} disabled={exporting}>
              <DownloadIcon size={14} />
              {exporting ? "Exporting…" : "Export interested learners"}
            </Button>
          }
        />

        {exportError && <p className="text-12 text-destructive">{exportError}</p>}
        {leadCounts && (
          <p className="text-12 text-muted-foreground">
            Exported {leadCounts.total.toLocaleString()} interested learners ·{" "}
            {leadCounts.withSignal.toLocaleString()} with a signal ·{" "}
            {leadCounts.signedUpOnly.toLocaleString()} signed up only
          </p>
        )}

        <div className="flex items-center gap-3 flex-wrap">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
            placeholder="Search name, email or username…"
            className="max-w-xs h-10 text-14"
          />
          <FilterChips
            value={role}
            onChange={(v) => {
              setRole(v)
              setPage(1)
            }}
            options={[
              { value: "all", label: "All" },
              { value: "USER", label: "Students" },
              { value: "INSTRUCTOR", label: "Instructors" },
              { value: "ADMIN", label: "Admins" },
            ]}
          />
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-14 rounded-lg" />
            ))}
          </div>
        ) : !data || data.users.length === 0 ? (
          <EmptyState
            icon={UsersIcon}
            title="No users found"
            description="Try a different search or filter."
          />
        ) : (
          <>
            <div className="rounded-lg border border-line-subtle bg-surface-elevated overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead className="hidden md:table-cell">Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead className="hidden sm:table-cell">Application</TableHead>
                    <TableHead className="hidden lg:table-cell">Joined</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.users.map((u) => (
                    <TableRow
                      key={u.id}
                      className="cursor-pointer"
                      onClick={() => setSelected(u)}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar className="h-7 w-7 shrink-0">
                            {u.avatarUrl && <AvatarImage src={u.avatarUrl} />}
                            <AvatarFallback className="text-[10px] bg-surface-strong text-fg">
                              {u.name[0]?.toUpperCase() ?? "?"}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <p className="font-medium truncate max-w-[160px] flex items-center gap-1.5">
                              {u.name}
                              {u.id === me.id && (
                                <Badge variant="outline" className="text-[8px]">you</Badge>
                              )}
                            </p>
                            <p className="text-[10px] text-muted-foreground md:hidden truncate max-w-[160px]">
                              {u.email}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-muted-foreground">
                        {u.email}
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5">
                          <StatusBadge status={u.role} />
                          {u.adminLevel === "super" && (
                            <Badge variant="outline" className="text-[10px]">Super admin</Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {u.instructorStatus !== "none" ? (
                          <span className="capitalize text-muted-foreground">
                            {u.instructorStatus.replace(/_/g, " ")}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/40">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-muted-foreground">
                        {formatDate(u.createdAt)}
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

      {/* User detail sheet */}
      <Sheet open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle className="flex items-center gap-3">
                  <Avatar className="h-10 w-10">
                    {selected.avatarUrl && <AvatarImage src={selected.avatarUrl} />}
                    <AvatarFallback className="bg-surface-strong text-fg">
                      {selected.name[0]?.toUpperCase() ?? "?"}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 text-left">
                    <p className="text-14 font-semibold truncate">{selected.name}</p>
                    <p className="text-12 text-muted-foreground font-normal truncate">
                      {selected.email}
                    </p>
                  </div>
                </SheetTitle>
              </SheetHeader>

              <div className="px-4 pb-6 space-y-4">
                <div className="flex items-center gap-2">
                  <StatusBadge status={selected.role} />
                  {selected.adminLevel === "super" && (
                    <Badge variant="outline" className="text-[10px]">Super admin</Badge>
                  )}
                  {/* 2026-11-12: read from the fresh detail when loaded; the row copied when the sheet
                      opened kept the old status after a role change. Was: selected.instructorStatus */}
                  {(detail?.instructorStatus ?? selected.instructorStatus) !== "none" && (
                    <Badge variant="outline" className="text-[10px]">
                      application: {detail?.instructorStatus ?? selected.instructorStatus}
                    </Badge>
                  )}
                  {selected.verified && (
                    <Badge variant="secondary" className="text-[10px]">verified</Badge>
                  )}
                </div>

                {detail && (
                  <div className="grid grid-cols-3 gap-2">
                    <StatTile label="Enrolled" value={detail.enrollmentCount} className="p-3" />
                    <StatTile label="Orders" value={detail.orderCount} className="p-3" />
                    <StatTile label="Courses" value={detail.coursesOwned} className="p-3" />
                  </div>
                )}

                {detail?.latestApplication && (
                  <a
                    href={`/admin/applications/${detail.latestApplication.id}`}
                    className="block rounded-lg border border-line-subtle px-3 py-2 hover:bg-surface-hover transition-colors"
                  >
                    <p className="text-12 font-medium">Latest instructor application</p>
                    <p className="text-[11px] text-muted-foreground capitalize">
                      {detail.latestApplication.status.replace(/_/g, " ")} ·{" "}
                      {formatDate(detail.latestApplication.createdAt)}
                    </p>
                  </a>
                )}

                {/* Role management */}
                <div className="space-y-2 pt-2 border-t border-line-subtle">
                  <p className="text-12 font-semibold">Change role</p>
                  {selected.id === me.id ? (
                    <p className="text-[11px] text-fg-muted">
                      You can&apos;t change your own role.
                    </p>
                  ) : !superMe && selected.role === "ADMIN" ? (
                    <p className="text-[11px] text-fg-muted">
                      Only a super admin can change an admin&apos;s role.
                    </p>
                  ) : (
                    <div className="flex items-center gap-2">
                      {((superMe ? ["USER", "INSTRUCTOR", "ADMIN"] : ["USER", "INSTRUCTOR"]) as Role[]).map((r) => (
                        <Button
                          key={r}
                          size="sm"
                          variant={selected.role === r ? "secondary" : "outline"}
                          disabled={selected.role === r}
                          onClick={() => {
                            setActionError(null)
                            setPendingRole(r)
                          }}
                          className="text-12 capitalize"
                        >
                          {r.toLowerCase()}
                        </Button>
                      ))}
                    </div>
                  )}
                  {superMe && selected.role === "ADMIN" && selected.id !== me.id && (
                    <Link
                      href="/admin/team"
                      className="block text-[11px] text-fg-muted underline-offset-4 hover:underline"
                    >
                      Admin levels are on Team
                    </Link>
                  )}
                  {actionError && <p className="text-12 text-error-text">{actionError}</p>}
                </div>

                {/* Faculty profile (spec §10) — instructors and admins only */}
                {selected.role !== "USER" && (
                  <div className="space-y-2 pt-2 border-t border-line-subtle">
                    <p className="text-12 font-semibold">Faculty profile</p>
                    <p className="text-[11px] text-fg-muted">
                      Specialization, biography, experience, credentials, country, links and the featured flag.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 text-12"
                      onClick={() => setFacultyUserId(selected.id)}
                    >
                      <UserRoundPenIcon size={14} aria-hidden />
                      Edit faculty profile
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Role change confirm */}
      <Dialog open={pendingRole !== null} onOpenChange={(open) => !open && setPendingRole(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change role to {pendingRole?.toLowerCase()}?</DialogTitle>
            <DialogDescription>
              {pendingRole === "ADMIN" ? (
                <>
                  <span className="font-medium text-foreground">Careful:</span> ADMIN unlocks this
                  admin console <em>and</em> admin surfaces in the mobile app (e.g. Vision
                  catalogue admin). The role is written to the database and mirrored to Clerk.
                </>
              ) : pendingRole === "INSTRUCTOR" ? (
                <>Grants the instructor portal and course creation. Mirrored to Clerk metadata.</>
              ) : (
                // 2026-11-12: a demoted instructor's scheduled classes are now cancelled (lib/auth/admin.ts). Was:
                // <>Revokes instructor/admin access. Their courses stay untouched.</>
                <>
                  Revokes instructor/admin access. Their courses stay untouched, but any classes they
                  have scheduled are cancelled.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          {/* Error surfaces inside the dialog — previously it rendered in the
              sheet, hidden behind this modal. */}
          {actionError && <p className="text-12 text-error-text">{actionError}</p>}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingRole(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant={pendingRole === "ADMIN" ? "destructive" : "default"}
              disabled={roleMutation.isPending}
              onClick={() => {
                if (selected && pendingRole) {
                  roleMutation.mutate({ userId: selected.id, newRole: pendingRole })
                }
              }}
            >
              {roleMutation.isPending ? "Saving…" : "Confirm change"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Faculty profile editor — mounted only while open */}
      {facultyUserId && (
        <FacultyProfileDialog userId={facultyUserId} onClose={() => setFacultyUserId(null)} />
      )}
    </>
  )
}
