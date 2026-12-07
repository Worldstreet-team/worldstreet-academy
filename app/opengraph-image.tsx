import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { ImageResponse } from "next/og"
import { BRAND } from "@/lib/brand"

/**
 * Site-wide share card (1200×630): the Academy lockup on the light page (green
 * Academy app icon since 2026-12-01; gold is WorldStreet's only). Every
 * route inherits it unless its metadata sets `openGraph` itself — a program
 * with a thumbnail does (app/(marketing)/programs/[slug]/page.tsx).
 *
 * Satori renders outside the CSS cascade, so the tokens are literals here,
 * each named after its token (light, "Academy green" in app/globals.css).
 * Type is next/og's bundled Noto Sans: no font is fetched at build time.
 */

export const alt = BRAND.name
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

const PAGE = "#F7F9F8" // --color-canvas (light page)
const INK = "#0A0A0A" // --color-fg
const MUTED = "#78716C" // --color-fg-muted
const GREEN = "#0B6E41" // --color-green-700 (the eyebrow's text green)

export default async function OpengraphImage() {
  // public/brand/academy-app-icon-512.png is square: the white mark on the green tile.
  const mark = await readFile(join(process.cwd(), "public/brand/academy-app-icon-512.png"))
  const markSrc = `data:image/png;base64,${mark.toString("base64")}`

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 80,
          background: PAGE,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- metadata route (ImageResponse/Satori), not a browser <img>; the rule's own opengraph-image bypass fails to match on a Windows absolute path (non-global path.sep replace). */}
          <img src={markSrc} width={96} height={96} alt="" />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 46, color: INK, letterSpacing: -1 }}>{BRAND.wordmark}</div>
            <div style={{ fontSize: 22, color: GREEN, letterSpacing: 5, textTransform: "uppercase" }}>
              {BRAND.eyebrow}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ maxWidth: 960, fontSize: 68, lineHeight: 1.1, color: INK, letterSpacing: -2 }}>
            {BRAND.tagline}
          </div>
          <div style={{ marginTop: 24, fontSize: 28, color: MUTED }}>{BRAND.name}</div>
        </div>
      </div>
    ),
    size
  )
}
