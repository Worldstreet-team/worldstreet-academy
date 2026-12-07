# AGENTS.md

This file provides guidance to Codex (Codex.ai/code) when working with code in this repository.

## Agent Behavior

- **Think before coding.** Read the surrounding code first. If the request is ambiguous — which role can do it, which bucket a file lands in, whether money moves — ask instead of guessing.
- **Simplicity first.** No new abstraction layers, wrappers, or "flexible" config for a single call site. Match the pattern already in the neighboring file.
- **Surgical changes.** Touch only the files the task requires. No drive-by refactors, dependency bumps, reformatting, or renames.
- **Goal-driven execution.** Finish with explicit verification: `pnpm lint` and `npx tsc --noEmit` at minimum; drive the affected route in `pnpm dev` for behavior changes. Report failures with output — never claim done on unverified work.
- **No new deps** without asking. No `any` to silence TypeScript. No secrets or env values in code.

## Commands

```bash
pnpm dev                 # dev server :3000
pnpm build               # production build
pnpm lint                # eslint flat config (next core-web-vitals + typescript)
npx tsc --noEmit         # typecheck — no package script exists
pnpm seed                # scripts/seed.ts — demo instructor + courses
```

pnpm 10.32.0 is enforced via `packageManager`. **No test runner is configured** — verification is manual/E2E, so there is no single-test command; do not invent one.

`scripts/*.{ts,mjs}` are one-off maintenance jobs run directly (`npx tsx scripts/backfill-avatars.ts`, `node scripts/grant-admin.mjs`). They load `.env.local`. Several mutate production data (`reconcile-orders`, `migrate-exam-indexes`, `grandfather-instructors`, `upload-program-art`) — read before running.

Art (Phase 9): `node scripts/optimize-art.mjs <dir> [out] [WxH]` converts source images to WebP (default `public/art/schools/`, 1600×1000) — no env, no database. The covers and program art are code-rendered by a path tracer in headless Chromium, source in `scripts/art/school-covers/` (global Playwright install; Playwright is not a project dependency — see that folder's `NOTES.md`). `upload-program-art.mjs` writes to production: it uploads program thumbnails to the public R2 bucket and sets `thumbnailUrl` where empty. Dry run by default; `--apply` refuses without `MONGODB_URI` on the command line.

Deploys are Docker on Coolify, **not Vercel**. The Dockerfile copies `next.config.ts` into the runner on purpose: `next start` reads `images.remotePatterns` at runtime.

## Stack

Next.js 16 App Router · React 19 · TypeScript strict · MongoDB/Mongoose · Clerk · Tailwind v4 · Shadcn Nova (Base UI) · Ably · Cloudflare RealtimeKit · Cloudflare R2 · Zod · TanStack Query · Zustand.

Imports use `@/*` → repo root. Zod is imported as `import { z } from "zod/v4"`.

## Architecture

**Route groups** — `(marketing)` public · `(auth)` local-dev sign-in only · `(platform)` `/dashboard/*` · `(checkout)` `/dashboard/checkout*` (chrome-less) · `(start)` `/dashboard/start` (redirect only — the retired school picker forwards old links to `/schools[/<slug>]`; kept outside `(platform)` so the gate never runs on it) · `(instructor)` `/instructor/*` · `(admin)` `/admin/*`.

`middleware.ts` enforces only *authentication* (plus an `x-next-pathname` header for server components). **Role gating lives in each group's `layout.tsx`** — instructor requires `INSTRUCTOR|ADMIN` else redirects to `/dashboard/become-instructor`; admin requires `ADMIN`. Put new gates there, not in middleware. `(platform)/layout.tsx` also holds the **school-first gate** (`needsSchoolChoice`, `lib/start-gate.ts`): a `USER` with no enrollment and no `EnrollmentIntent` is sent to `/schools` (or `/schools/<slug>` when the landing's `wsa_school` cookie names a school — `schoolsPathFor`). It fails open. Exempt paths are listed in that module. There is no "Step N of M" wizard: the journey is blueprint §17/§18, Homepage → School → Program → Package → Checkout — packages are chosen on `/programs/<slug>`, and checkout shows the chosen package as a summary (owner, 2026-09-18; plan D15).

**School first (Phase 9).** Each fact has one home; import it, never re-derive it inline:
- `lib/start-gate.ts` + `lib/actions/enrollment-intent.ts` — the saved school (`EnrollmentIntent`, one per user, saved when a learner reaches checkout, converted lazily when its enrollment exists; the money path never writes it).
- `lib/school-art.ts` — school covers, `PROGRAM_ART` and `programArt` (the program's own uploaded thumbnail → its `PROGRAM_ART` file → its school's cover). Student and public read models apply it; instructor ones deliberately do not.
- `lib/program-rail.ts` — what the student program page may print about price and size (an enrolled learner is never quoted a price; a ladder reads "From"; zeros are omitted).

**Local-dev switch.** A `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` starting with `pk_test_` selects local `/login`; otherwise sign-in lives on the hub (`www.worldstreetgold.com/login`) and the Academy shares its Clerk session as a subdomain — **not** satellite mode (never set `isSatellite`/`domain`: the Academy is not a registered satellite, and clerk-js then sends every signed-out visitor to a `/v1/client/sync` that fails). This branch is repeated in `middleware.ts`, `app/layout.tsx`, and every authed layout — mirror it in any new auth redirect.

**Auth.** Clerk is the identity provider; **MongoDB is authoritative for `role`**. `lib/auth/sync.ts` resolves a Clerk id via `authUserId` *or* `linkedAuthIds` (mobile and dev Clerk instances mint different ids per human), and on an email match it **links** the new id — never overwrite `authUserId`, it is the wallet subject. Clerk metadata may only upgrade a `USER`, never demote.

- RSC pages/layouts → `getCachedUser()` (`lib/auth/cached.ts`, `React.cache`-deduped)
- Server actions → `getCurrentUser()`; admin actions → `requireAdmin()` (throws, caught into the error shape)

**Data.** `connectDB()` from `lib/db` caches the connection on `global` — call it first in every action and route. Models are barrel-exported from `lib/db/models`.

**Mutations are server actions**, not API routes. Every action in `lib/actions/*.ts` follows: `connectDB()` → auth/ownership check → Zod parse → mutate → `revalidatePath()` → return `{ success: true, data }` or `{ success: false, error, code? }`. Actions **return** errors; they do not throw across the boundary.

Only four route handlers exist, for what actions can't do: `/api/calls/end` (sendBeacon), `/api/messages/poll`, and `/api/cron/{earnings,reminders}` (POST, `Authorization: Bearer $CRON_SECRET`, idempotent, run as Coolify scheduled tasks).

**Money.** The Academy holds no balance. `lib/wallet.ts` is a server-only client for the central Worldstreet Wallet; amounts are **integer US cents**. Missing wallet env = disabled = every money op **fails closed**; paid enrollment must never succeed without a confirmed debit. Flow: charge → `Order` + `PaymentEvent` → `Enrollment` → instructor `Earning` (pending, matures after `EARNINGS_CLEARING_DAYS`, split by `INSTRUCTOR_REVENUE_SHARE`). Refunds clawback reusing the credit reference as idempotency key.

**Realtime.** `lib/call-events.ts` is an **Ably** bus: one channel per user (`user:<id>`, event `event`, type discriminator in payload) carrying `call:*`, `message:*`, `meeting:*`. Actions publish via REST; clients subscribe via `lib/hooks/use-call-events.ts` with a token from `getAblyTokenAction`.

A/V calls and live meetings use Cloudflare RealtimeKit (Dyte REST, `lib/realtime.ts`). `lib/rtk-client.ts` is a **module-level singleton kept outside React state** so the WebSocket survives re-renders and HMR — do not convert it to `useRealtimeKitClient()`. `reactStrictMode: false` exists for this reason. `participantLeft` is debounced ~3s to swallow the SDK's phantom leave.

**Storage.** R2 via S3 SDK (`lib/r2.ts`) with presigned browser uploads. **Two buckets by design**: `R2_BUCKET_NAME` is public (thumbnails, video); `R2_RESOURCES_BUCKET_NAME` must have no public access — paid resources are stored as keys only and resolved to short-lived signed URLs at download. Never write a paid resource to the public bucket.

**Vivid AI** (`lib/vivid/`, `components/vivid/`) — OpenAI Realtime voice assistant over WebRTC, mounted in all authed layouts. `prompt.ts` builds a pathname-aware prompt; `functions.ts` splits client (navigation/UI) vs server (data) tools.

## UI Conventions

- **Design system (since 2026-12-07): Joshua Miller's WorldStreet design system** (repo https://github.com/Worldstreet-team/worldstreet-ds, docs https://worldstreet-ds.vercel.app). Read `worldstreet/DESIGN.md` before any UI work. `worldstreet/` is synced from the `@worldstreet` registry (`pnpm exec shadcn add @worldstreet/foundation --overwrite`), never edit it (it overwrites `lib/utils.ts`, so the Academy's own helpers live in `lib/format.ts`). `data-platform="academy"` on `<html>` makes the brand the system's Academy green. Use its token classes (`bg-canvas`, `bg-surface-*`, `text-fg`, `text-fg-muted`, `bg-brand-solid`, `text-brand-text`, `success-*`/`error-*`/`warning-*`, `border-line-subtle`, `text-12/14/16/20/24…`, `shadow-raised/overlay/modal`, `duration-[var(--ws-duration-fast)]`). Tailwind's default type sizes, shadows and `leading-tight`-style names are gone. Icons: `@/components/icons` (generated onto `@worldstreet/icons` by `_notes/academy-redesign/wsds/gen-icons.py`). The components in `components/ui` stay Base UI (`render` props): never `shadcn add` a `@worldstreet` component over them, they are Radix. The footer carries the licence's credit link.
- **Base UI composition uses the `render` prop, never `asChild`**: `<Button render={<Link href="…" />}>`.
- Icons: every icon is the system's duotone glyph through `components/icons.tsx` — named exports keep the old lucide/Hugeicons names, `<Icon icon="name">` for new code, `<Glyph icon={X}>` (or `components/shared/render-icon.tsx`) for runtime-chosen icons. Gold gradient by default; a meaning colour class (`text-ws-danger`, `text-primary-foreground` …) or a gold surface turns a glyph to currentColor, `.ws-icon-mono` on a wrapper forces it. lucide-react and @hugeicons are no longer used — never re-add them; never emoji.
- Theming: `next-themes` toggles dark/light and `ThemeProvider` keeps `data-theme="dark|light"` on `<html>` in step. Dark is the default. A section that stays dark in light mode carries `data-theme="dark" data-brand="worldstreet"`; the printed certificate is a light island (`data-theme="light"` wrapping a `data-brand` element).
- Radii and motion: cards 20px (`rounded-[20px]` / `rounded-card`), buttons and CTAs are pills (`rounded-full`; `components/ui/button.tsx` is a pill at every size), icon chips 9px. Motion uses the system's springs; opacity/transform/filter only, no hover scaling, honour reduced motion.
- Owner, 2026-09-18 (revised 2026-09-21): the landing hero may auto-advance a background slideshow (pause control, pauses off-screen/hidden tab, no autoplay under reduced motion) — the one exception to the no-loops rule. It cycles four student cutouts (`public/brand/hero/`, each holding something with the gold W mark); a chosen school brings on that school's cover instead, and "Clear" returns to the students.
- Gold is reserved for primary CTAs, active nav and brand moments; accents appear only as ~13% washes behind icons. Money/stats use tabular numerals.
- **Brand lockup** (ratified 2026-08-03, design-system 04-components → TopNav): gold wsa-mark 26px (`/brand/wsa-mark.png`, unboxed) + "WorldStreet" Manrope SemiBold 15 + gold uppercase app eyebrow ("ACADEMY"; "ADMIN" in the admin shell). Used in all three sidebars, the marketing navbar and footer — never a typed-letter "W" tile. Cross-app links live in the sidebar "WorldStreet apps" group with DS labels (Dashboard/Xstream/Social/Shop).
- RSC-first — add `"use client"` only where interaction requires it.
- Page content uses `pb-24 md:pb-8` to clear the mobile bottom nav.
- Section separators use `·`, not `|`. Ratings are orange filled `star` (`--ws-accent-star`, the one sanctioned literal).
- Translation is a custom UI driving a hidden Google Translate widget (`components/translator/`).

## Repo Docs — Trust Level

- `REALTIME_IMPLEMENTATION.md` — RTK/Dyte lessons valid; its **SSE sections are outdated** (replaced by Ably, `/api/calls/events` is gone).
- `projectscope.md` — original scope; its "mock data / TBD" stack is historical.
- `context.md` — running UI decision log, partially stale.
