import { toast } from "sonner"

import { errorDetails, errorMessage, logBackgroundError } from "./background-errors"

/** Keep the original rejection for diagnostics and deduplicate only identical failures. */
export function installGlobalErrorHandlers(target: Window, context: string): () => void {
  const seen = new Set<string>()
  const report = (error: unknown) => {
    const details = errorDetails(error)
    logBackgroundError(context, error)
    if (seen.has(details)) return
    seen.add(details)
    toast.error(errorMessage(error))
  }
  const rejection = (event: PromiseRejectionEvent) => report(event.reason)
  const failure = (event: ErrorEvent) => {
    if (event.message.startsWith("ResizeObserver loop")) return
    report(event.error ?? `${event.message} @ ${event.filename}:${event.lineno}:${event.colno}`)
  }
  target.addEventListener("unhandledrejection", rejection)
  target.addEventListener("error", failure)
  return () => {
    target.removeEventListener("unhandledrejection", rejection)
    target.removeEventListener("error", failure)
  }
}
