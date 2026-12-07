"use client"
import { BookIcon, ClipboardListIcon, DownloadIcon, FileIcon, LinkIcon, LoaderCircleIcon, LockIcon, PresentationIcon } from "@/components/icons"

import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { listCourseResources, getResourceDownloadUrl } from "@/lib/actions/resources"
import type { ResourceKind } from "@/lib/db/models/resource"

import { RenderIcon } from "@/components/shared/render-icon"

const KIND_ICON: Record<ResourceKind, typeof FileIcon> = {
  pdf: FileIcon,
  ebook: BookIcon,
  worksheet: ClipboardListIcon,
  template: FileIcon,
  slides: PresentationIcon,
  link: LinkIcon,
}

const KIND_LABEL: Record<ResourceKind, string> = {
  pdf: "PDF",
  ebook: "eBook",
  worksheet: "Worksheet",
  template: "Template",
  slides: "Slides",
  link: "Link",
}

function formatSize(bytes: number) {
  if (!bytes) return ""
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Downloadable materials for a course. Locked items stay visible (so learners
 * can see what enrolling gets them) but the download action is server-gated —
 * clicking it without access returns an error rather than a file.
 */
export function CourseResources({ courseId, lessonId }: { courseId: string; lessonId?: string }) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { data: resources = [], isLoading } = useQuery({
    queryKey: ["course-resources", courseId],
    queryFn: () => listCourseResources(courseId),
  })

  // Course-level materials always show; lesson-level ones only on their lesson.
  const visible = resources.filter((r) => !r.lessonId || !lessonId || r.lessonId === lessonId)

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 py-4 text-14 text-muted-foreground">
        <LoaderCircleIcon  size={14} className="animate-spin" />
        Loading resources…
      </div>
    )
  }

  if (visible.length === 0) return null

  async function download(id: string) {
    setBusyId(id)
    setError(null)
    // 2026-11-12: a thrown call (offline, a tab left open across a deploy) left
    // the row spinning; and a phone browser blocks window.open after an await,
    // so the download silently never started — it opens in this tab instead.
    // const result = await getResourceDownloadUrl(id)
    // setBusyId(null)
    // if (result.success && result.url) {
    //   window.open(result.url, "_blank", "noopener")
    // } else {
    //   setError(result.error || "Couldn't start the download")
    // }
    let result: Awaited<ReturnType<typeof getResourceDownloadUrl>>
    try {
      result = await getResourceDownloadUrl(id)
    } catch {
      setBusyId(null)
      setError("We couldn't reach the server. Check your connection, or reload the page.")
      return
    }
    setBusyId(null)
    if (result.success && result.url) {
      const opened = window.open(result.url, "_blank")
      if (opened) opened.opener = null
      else window.location.assign(result.url)
    } else {
      setError(result.error || "Couldn't start the download")
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="text-14 font-semibold">Resources</h3>

      {error && (
        <div className="rounded-lg bg-error-bg-subtle border border-error-border px-3 py-2">
          <p className="text-12 text-error-text">{error}</p>
        </div>
      )}

      <div className="space-y-2">
        {visible.map((r) => {
          const Icon = KIND_ICON[r.kind] ?? FileIcon
          return (
            <div
              key={r.id}
              className="flex items-center gap-3 rounded-lg border border-line-subtle bg-card px-3 py-2.5"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                <RenderIcon icon={r.locked ? LockIcon : Icon}
                  
                  size={16}
                  className={r.locked ? "text-muted-foreground/50" : "text-foreground"} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-14 font-medium">{r.title}</p>
                  {r.isFree && (
                    <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                      Free
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {KIND_LABEL[r.kind]}
                  {r.sizeBytes ? ` · ${formatSize(r.sizeBytes)}` : ""}
                  {r.description ? ` · ${r.description}` : ""}
                </p>
              </div>
              <Button
                variant={r.locked ? "ghost" : "outline"}
                size="sm"
                disabled={r.locked || busyId === r.id}
                onClick={() => download(r.id)}
                className="shrink-0 gap-1.5 text-12"
              >
                {busyId === r.id ? (
                  <LoaderCircleIcon  size={13} className="animate-spin" />
                ) : (
                  <RenderIcon icon={r.locked ? LockIcon : DownloadIcon}  size={13} />
                )}
                {r.locked ? "Locked" : r.kind === "link" ? "Open" : "Download"}
              </Button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
