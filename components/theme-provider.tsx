"use client"

import { useEffect } from "react"
import { ThemeProvider as NextThemesProvider, useTheme, type ThemeProviderProps } from "next-themes"
import { LIGHT_ONLY } from "@/lib/theme"

/* next-themes owns the light/dark choice (the .dark class for shadcn's
   `dark:` variants); the design system's palette follows data-theme on
   <html>. This keeps the two in lockstep, so the system's tokens — not a
   parallel class system — decide every colour. */
function WsThemeSync() {
  const { resolvedTheme } = useTheme()
  useEffect(() => {
    if (!resolvedTheme) return
    document.documentElement.setAttribute("data-theme", resolvedTheme === "light" ? "light" : "dark")
  }, [resolvedTheme])
  return null
}

export function ThemeProvider({ children, ...props }: ThemeProviderProps) {
  return (
    // LIGHT_ONLY pins light and ignores a saved "dark" choice; the dark path stays intact behind it.
    <NextThemesProvider {...props} forcedTheme={LIGHT_ONLY ? "light" : props.forcedTheme}>
      <WsThemeSync />
      {children}
    </NextThemesProvider>
  )
}
