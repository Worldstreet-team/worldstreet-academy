import { reportClientError } from "@/lib/report-client-error"

// Runs in the browser before the app starts (Next 16), on every page. Keep it tiny.
window.addEventListener("error", (event) => reportClientError("error", event.error ?? event.message))
window.addEventListener("unhandledrejection", (event) => reportClientError("unhandledrejection", event.reason))
