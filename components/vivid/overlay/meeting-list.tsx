"use client"
import { UsersIcon } from "@/components/icons"

import { motion } from "motion/react"


export interface MeetingItem {
  id?: string
  title: string
  status: string
  hostName?: string
  participantCount?: number
}

export function MeetingList({ data }: { data: unknown }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = Array.isArray(data) ? data : (data as any)?.meetings || []

  return (
    <div className="space-y-3">
      {items.slice(0, 10).map((m: MeetingItem, i: number) => (
        <motion.div
          key={m.id || i}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.04 }}
          className="flex items-center gap-3 p-3.5 rounded-lg bg-card/50 border border-line-subtle
                     hover:border-foreground/10 hover:bg-card/70 transition-all duration-[var(--ws-duration-standard)]"
        >
          <div className="p-2 rounded-lg bg-accent/30">
            <UsersIcon  size={16} className="text-foreground/70" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-14 font-medium truncate">{m.title}</p>
            <p className="text-12 text-muted-foreground">
              {m.hostName} · {m.participantCount || 0} participants
            </p>
          </div>
          <span className={`text-[11px] px-2.5 py-1 rounded-lg font-medium ${
            m.status === "active" ? "bg-success-bg-subtle text-success-text" :
            m.status === "waiting" ? "bg-warning-bg-subtle text-warning-text" :
            "bg-accent/30 text-muted-foreground"
          }`}>
            {m.status}
          </span>
        </motion.div>
      ))}
      {items.length === 0 && (
        <p className="text-14 text-muted-foreground">No active meetings.</p>
      )}
    </div>
  )
}
