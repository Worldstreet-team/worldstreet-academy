import NotFound from "@/app/not-found"

// A marketing page's notFound() (e.g. /faculty while hidden) renders under the navbar: one lockup, not two (Owen, 2026-12-01).
export default function MarketingNotFound() {
  return <NotFound bare />
}
