"use client"
import { ChevronRightIcon, SearchIcon, UserIcon } from "@/components/icons"

import Image from "next/image"
import { motion } from "motion/react"


export function SearchResultsList({ data }: { data: unknown }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = Array.isArray(data) ? data : (data as any)?.users || (data as any)?.results || []

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center">
        <div className="p-4 rounded-lg bg-accent/20 mb-4">
          <SearchIcon  size={28} className="text-muted-foreground/50" />
        </div>
        <p className="text-muted-foreground text-14">No results found.</p>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      {items.slice(0, 15).map((user: any, i: number) => (
        <motion.div
          key={user.id || user._id || i}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.03 }}
          className="flex items-center gap-3 p-3 rounded-lg bg-card/50 border border-line-subtle
                     hover:border-foreground/10 hover:bg-card/70 transition-all duration-[var(--ws-duration-standard)]"
        >
          <div className="relative w-10 h-10 rounded-full bg-accent/20 overflow-hidden shrink-0 ring-1 ring-border/20">
            {user.avatar || user.avatarUrl ? (
              <Image src={user.avatar || user.avatarUrl} alt="" fill className="object-cover" sizes="40px" />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <UserIcon  size={18} className="text-muted-foreground/50" />
              </div>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-14 font-medium text-foreground truncate">
              {user.name || `${user.firstName || ""} ${user.lastName || ""}`.trim() || "User"}
            </p>
            {(user.email || user.role) && (
              <p className="text-[11px] text-muted-foreground truncate">
                {user.role ? <span className="capitalize">{user.role}</span> : null}
                {user.role && user.email ? " · " : ""}
                {user.email}
              </p>
            )}
          </div>
          <ChevronRightIcon  size={14} className="text-muted-foreground/30 shrink-0" />
        </motion.div>
      ))}
    </div>
  )
}
