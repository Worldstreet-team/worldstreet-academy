"use client"

import * as React from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"

type LinkButtonProps = Omit<React.ComponentProps<typeof Button>, "render"> & {
  href: string
  /** Opens in a new tab (an outside link). */
  external?: boolean
}

/**
 * A Button that is a link, for server components. A server page that passes
 * `render={<Link />}` to the client Button can have that element streamed
 * late on a large page; the Button then clones a placeholder and the whole
 * page fails ("Something went wrong" on video lessons, 2026-12-17). Building
 * the link here, on the client, keeps it out of the server payload.
 */
export function LinkButton({ href, external, ...props }: LinkButtonProps) {
  return (
    <Button
      render={external ? <a href={href} target="_blank" rel="noopener noreferrer" /> : <Link href={href} />}
      {...props}
    />
  )
}
