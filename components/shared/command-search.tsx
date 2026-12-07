"use client"
import { BookOpenIcon, BookmarkIcon, ChartNoAxesColumnIcon, HouseIcon, LogOutIcon, MoonIcon, SearchIcon, SettingsIcon, SunIcon, UserIcon, type IconComponent } from "@/components/icons"

import * as React from "react"
import Image from "next/image"
import { useRouter, usePathname } from "next/navigation"
import { useTheme } from "next-themes"
import { LIGHT_ONLY } from "@/lib/theme"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet"
import { type BrowseCourse } from "@/lib/actions/student"
import { useBrowseCourses } from "@/lib/hooks/queries"
import { useOptionalUser } from "@/components/providers/user-provider"
import { LogoutConfirmDialog } from "@/components/shared/logout-confirm-dialog"


import { RenderIcon } from "@/components/shared/render-icon"

/* ── Types ────────────────────────────────────────────── */
type CommandItem = {
  id: string
  label: string
  description?: string
  icon: IconComponent
  thumbnail?: string | null
  action: () => void
  section: "courses" | "pages" | "tools"
}

/* ── Pages & tools factory ────────────────────────────── */
// 2026-11-12: `canTeach` hides the instructor switch from learners; `onLogout` opens the real sign-out.
// function useCommandItems(courses: BrowseCourse[], isInstructor: boolean) {
// 2026-11-12: `isAdminArea` swaps the learner catalogue for the admin pages inside /admin.
function useCommandItems(
  courses: BrowseCourse[],
  isInstructor: boolean,
  canTeach: boolean,
  onLogout: () => void,
  isAdminArea = false
) {
  const router = useRouter()
  const { resolvedTheme, setTheme } = useTheme()

  const studentPages: CommandItem[] = [
    {
      id: "page-dashboard",
      label: "Dashboard",
      description: "Go to your dashboard",
      icon: HouseIcon,
      action: () => router.push("/dashboard"),
      section: "pages",
    },
    {
      id: "page-my-courses",
      label: "My programs",
      description: "View enrolled courses",
      icon: BookOpenIcon,
      action: () => router.push("/dashboard/my-courses"),
      section: "pages",
    },
    {
      id: "page-browse",
      label: "Browse Programs",
      description: "Explore the course catalog",
      icon: SearchIcon,
      action: () => router.push("/dashboard/courses"),
      section: "pages",
    },
    {
      id: "page-bookmarks",
      label: "Bookmarks",
      description: "Your saved courses",
      icon: BookmarkIcon,
      action: () => router.push("/dashboard/bookmarks"),
      section: "pages",
    },
    {
      id: "page-profile",
      label: "Profile",
      description: "View your profile",
      icon: UserIcon,
      action: () => router.push("/dashboard/profile"),
      section: "pages",
    },
    {
      id: "page-settings",
      label: "Settings",
      description: "Account settings",
      icon: SettingsIcon,
      action: () => router.push("/dashboard/settings"),
      section: "pages",
    },
    {
      id: "page-instructor",
      label: "Instructor Dashboard",
      description: "Switch to instructor view",
      icon: ChartNoAxesColumnIcon,
      action: () => router.push("/instructor"),
      section: "pages",
    },
  ]

  const instructorPages: CommandItem[] = [
    {
      id: "page-instructor-dashboard",
      label: "Instructor Dashboard",
      description: "View analytics and stats",
      icon: ChartNoAxesColumnIcon,
      action: () => router.push("/instructor"),
      section: "pages",
    },
    {
      id: "page-my-courses",
      label: "My Courses",
      description: "Manage your courses",
      icon: BookOpenIcon,
      action: () => router.push("/instructor/courses"),
      section: "pages",
    },
    {
      id: "page-certificates",
      label: "Certificates & Ratings",
      description: "View student certificates",
      icon: BookmarkIcon,
      action: () => router.push("/instructor/certificates"),
      section: "pages",
    },
    {
      id: "page-new-course",
      label: "Create New Course",
      description: "Start a new course",
      icon: SettingsIcon,
      action: () => router.push("/instructor/courses/new"),
      section: "pages",
    },
    {
      id: "page-settings",
      label: "Settings",
      description: "Instructor settings",
      icon: SettingsIcon,
      action: () => router.push("/instructor/settings"),
      section: "pages",
    },
    {
      id: "page-student-view",
      label: "Student Dashboard",
      description: "Switch to student view",
      icon: HouseIcon,
      action: () => router.push("/dashboard"),
      section: "pages",
    },
  ]

  // 2026-11-12: a learner isn't offered the instructor switch (it only bounced them to "Become an instructor").
  // const pages = isInstructor ? instructorPages : studentPages
  const adminPages: CommandItem[] = (
    [
      ["Overview", "/admin", "Users, money and the tutor pipeline", HouseIcon],
      ["Tutor applications", "/admin/applications", "Review, interview and approve tutors", UserIcon],
      ["Users", "/admin/users", "Find people and change roles", UserIcon],
      ["Payments", "/admin/payments", "Orders and refunds", ChartNoAxesColumnIcon],
      ["Courses", "/admin/courses", "Programs, faculty, hide or show", BookOpenIcon],
      ["Enrollments", "/admin/enrollments", "Seats, plans and exports", BookOpenIcon],
      ["Cohorts", "/admin/cohorts", "Start dates and the website countdown", SettingsIcon],
      ["Partners", "/admin/partners", "Referral partners and CSV", ChartNoAxesColumnIcon],
      ["Reviews", "/admin/reviews", "Program reviews", BookmarkIcon],
      ["Exams", "/admin/exams", "Final exams", BookOpenIcon],
    ] as const
  ).map(([label, href, description, icon]) => ({
    id: `admin-${href}`,
    label,
    description,
    icon,
    action: () => router.push(href),
    section: "pages" as const,
  }))
  const pages = isAdminArea
    ? adminPages
    : isInstructor
      ? instructorPages
      : studentPages.filter((p) => canTeach || p.id !== "page-instructor")

  const tools: CommandItem[] = [
    // Dark mode is switched off, not deleted (lib/theme.ts): the toggle returns with the flag.
    ...(LIGHT_ONLY ? [] : [{
      id: "tool-dark-mode",
      label: resolvedTheme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode",
      description: "Toggle color theme",
      icon: resolvedTheme === "dark" ? SunIcon : MoonIcon,
      action: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
      section: "tools" as const,
    }]),
    {
      id: "tool-logout",
      label: "Log Out",
      description: "Sign out of your account",
      icon: LogOutIcon,
      // 2026-11-12: signs out for real (the shared confirm dialog). Was:
      // action: () => {
      //   // TODO: implement real logout
      //   router.push("/")
      // },
      action: onLogout,
      section: "tools",
    },
  ]

  // 2026-11-12: every course, so a search can find any of them; the list caps what it shows
  // (CommandSearch). Cut to 8 here first, most programs could never be found. Was:
  // const courseItems: CommandItem[] = courses.slice(0, 8).map((c) => ({
  const courseItems: CommandItem[] = courses.map((c) => ({
    id: `course-${c.id}`,
    label: c.title,
    description: c.pricing === "free" ? "Free" : `$${c.price}`,
    icon: BookOpenIcon,
    thumbnail: c.thumbnailUrl,
    action: () => router.push(`/dashboard/courses/${c.id}`),
    section: "courses" as const,
  }))

  // return [...courseItems, ...pages, ...tools] — 2026-11-12: no learner catalogue inside /admin
  return [...(isAdminArea ? [] : courseItems), ...pages, ...tools]
}

/* ── Shared results list ─────────────────────────────── */
function CommandList({
  items,
  query,
  activeIndex,
  setActiveIndex,
  onSelect,
  listRef,
}: {
  items: CommandItem[]
  query: string
  activeIndex: number
  setActiveIndex: (i: number) => void
  onSelect: (item: CommandItem) => void
  listRef: React.RefObject<HTMLDivElement | null>
}) {
  const sections = React.useMemo(() => {
    const map = new Map<string, CommandItem[]>()
    for (const item of items) {
      const arr = map.get(item.section) ?? []
      arr.push(item)
      map.set(item.section, arr)
    }
    return map
  }, [items])

  const sectionLabels: Record<string, string> = {
    courses: "Programs",
    pages: "Pages",
    tools: "Tools",
  }

  let globalIndex = -1

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-14 text-center">
        <div className="h-10 w-10 rounded-lg bg-muted/50 flex items-center justify-center mb-3">
          <SearchIcon  size={18} className="text-muted-foreground/50" />
        </div>
        <p className="text-14 text-muted-foreground">No results found</p>
        {query && <p className="text-[11px] text-muted-foreground/60 mt-1">Try a different search term</p>}
      </div>
    )
  }

  return (
    <>
      {Array.from(sections.entries()).map(([section, sectionItems]) => (
        <div key={section} className="px-1.5 py-1">
          <p className="px-2.5 py-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground/60">
            {sectionLabels[section] ?? section}
          </p>
          {sectionItems.map((item) => {
            globalIndex++
            const idx = globalIndex
            const isActive = idx === activeIndex
            return (
              <button
                key={item.id}
                type="button"
                data-active={isActive}
                onClick={() => onSelect(item)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-14 transition-all duration-[var(--ws-duration-fast)] ${
                  isActive
                    ? "bg-accent/80 text-accent-foreground"
                    : "text-foreground/80 hover:bg-accent/40"
                }`}
              >
                {item.thumbnail ? (
                  <div className="relative h-8 w-12 rounded-md bg-muted overflow-hidden shrink-0 ring-1 ring-border/20">
                    <Image
                      src={item.thumbnail}
                      alt={item.label}
                      fill
                      className="object-cover"
                      sizes="48px"
                    />
                  </div>
                ) : (
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      isActive ? "bg-foreground/10" : "bg-muted/50"
                    }`}
                  >
                    <RenderIcon icon={item.icon}
                      
                      size={14}
                      className={isActive ? "text-accent-foreground" : "text-muted-foreground/70"} />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate text-[13px] leading-[1.25]">{item.label}</p>
                  {item.description && (
                    <p className="text-[11px] text-muted-foreground/70 truncate mt-0.5">
                      {item.description}
                    </p>
                  )}
                </div>
                {isActive && (
                  <kbd className="text-[9px] hidden sm:inline-flex items-center rounded-xs border border-line-subtle bg-muted/50 px-1 py-0.5 tabular-nums text-muted-foreground/60">↵</kbd>
                )}
              </button>
            )
          })}
        </div>
      ))}
    </>
  )
}

/* ── Shared search input ─────────────────────────────── */
function SearchInput({
  inputRef,
  query,
  onQueryChange,
  onKeyDown,
  showEsc,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  query: string
  onQueryChange: (v: string) => void
  onKeyDown: (e: React.KeyboardEvent) => void
  showEsc?: boolean
}) {
  return (
    <div className="flex items-center gap-3 border-b border-line-subtle px-4 py-2.5">
      <SearchIcon  size={16} className="text-muted-foreground/60 shrink-0" />
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Search programs, pages, tools…"
        className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/50"
      />
      {showEsc && (
        <kbd className="hidden sm:inline-flex items-center rounded-xs border border-line-subtle bg-muted/50 px-1.5 py-0.5 text-[9px] tabular-nums text-muted-foreground/60">
          ESC
        </kbd>
      )}
    </div>
  )
}

/* ── Detect mobile ───────────────────────────────────── */
function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(false)
  React.useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener("resize", check)
    return () => window.removeEventListener("resize", check)
  }, [])
  return isMobile
}

/* ── Main Component ──────────────────────────────────── */
export function CommandSearch() {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [activeIndex, setActiveIndex] = React.useState(0)
  const { data: courses = [] } = useBrowseCourses()
  const listRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const isMobile = useIsMobile()
  const pathname = usePathname()
  
  // Detect if user is on instructor routes
  const isInstructor = pathname?.startsWith("/instructor") ?? false

  const viewer = useOptionalUser()
  const canTeach = viewer?.role === "INSTRUCTOR" || viewer?.role === "ADMIN"
  const [logoutOpen, setLogoutOpen] = React.useState(false)
  // const items = useCommandItems(courses, isInstructor) — 2026-11-12
  const isAdminArea = pathname?.startsWith("/admin") ?? false
  const items = useCommandItems(courses, isInstructor, canTeach, () => setLogoutOpen(true), isAdminArea)

  const filtered = React.useMemo(() => {
    // 2026-11-12: matches across every course first, then shows at most 8 of them. Was:
    // if (!query.trim()) return items
    // const q = query.toLowerCase()
    // return items.filter(
    //   (item) =>
    //     item.label.toLowerCase().includes(q) ||
    //     item.description?.toLowerCase().includes(q)
    // )
    const q = query.trim().toLowerCase()
    const matched = q
      ? items.filter((item) => item.label.toLowerCase().includes(q) || item.description?.toLowerCase().includes(q))
      : items
    let shownCourses = 0
    return matched.filter((item) => item.section !== "courses" || ++shownCourses <= 8)
  }, [items, query])

  // Keyboard shortcut
  React.useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault()
        setOpen((prev) => !prev)
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [])

  // Reset on open
  React.useEffect(() => {
    if (open) {
      setQuery("")
      setActiveIndex(0)
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [open])

  // Scroll active into view
  React.useEffect(() => {
    if (!listRef.current) return
    const active = listRef.current.querySelector("[data-active='true']")
    if (active) {
      active.scrollIntoView({ block: "nearest", behavior: "smooth" })
    }
  }, [activeIndex])

  function runItem(item: CommandItem) {
    setOpen(false)
    item.action()
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (filtered.length === 0) return
    
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, filtered.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === "Enter" && filtered[activeIndex]) {
      e.preventDefault()
      runItem(filtered[activeIndex])
    } else if (e.key === "Escape") {
      e.preventDefault()
      setOpen(false)
    }
  }

  function handleQueryChange(v: string) {
    setQuery(v)
    setActiveIndex(0)
  }

  // Mobile: bottom sheet drawer
  if (isMobile) {
    return (
      <>
      <LogoutConfirmDialog open={logoutOpen} onOpenChange={setLogoutOpen} />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" showCloseButton={false} className="p-0 gap-0 rounded-t-lg max-h-[85dvh] flex flex-col">
          <SheetTitle className="sr-only">Search</SheetTitle>

          {/* Drag handle */}
          <div className="flex justify-center pt-3 pb-1">
            <div className="h-1 w-8 rounded-full bg-muted-foreground/30" />
          </div>

          <SearchInput
            inputRef={inputRef}
            query={query}
            onQueryChange={handleQueryChange}
            onKeyDown={handleKeyDown}
          />

          <div ref={listRef} className="flex-1 overflow-y-auto max-h-[60dvh] overscroll-contain">
            <CommandList
              items={filtered}
              query={query}
              activeIndex={activeIndex}
              setActiveIndex={setActiveIndex}
              onSelect={runItem}
              listRef={listRef}
            />
          </div>
        </SheetContent>
      </Sheet>
      </>
    )
  }

  // Desktop: centered dialog
  return (
    <>
    <LogoutConfirmDialog open={logoutOpen} onOpenChange={setLogoutOpen} />
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-md p-0 gap-0 overflow-hidden rounded-lg border-line-subtle shadow-overlay"
      >
        <DialogTitle className="sr-only">Search</DialogTitle>

        <SearchInput
          inputRef={inputRef}
          query={query}
          onQueryChange={handleQueryChange}
          onKeyDown={handleKeyDown}
          showEsc
        />

        <div ref={listRef} className="max-h-72 overflow-y-auto overscroll-contain [scrollbar-width:thin]">
          <CommandList
            items={filtered}
            query={query}
            activeIndex={activeIndex}
            setActiveIndex={setActiveIndex}
            onSelect={runItem}
            listRef={listRef}
          />
        </div>

        {/* Footer hint */}
        <div className="border-t border-line-subtle px-4 py-1.5 flex items-center gap-3 text-[9px] text-muted-foreground/50">
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-xs border border-line-subtle bg-muted/40 px-1 py-0.5 tabular-nums">↑↓</kbd>
            navigate
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-xs border border-line-subtle bg-muted/40 px-1 py-0.5 tabular-nums">↵</kbd>
            select
          </span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-xs border border-line-subtle bg-muted/40 px-1 py-0.5 tabular-nums">esc</kbd>
            close
          </span>
        </div>
      </DialogContent>
    </Dialog>
    </>
  )
}
