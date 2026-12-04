import { error as logError } from "@tauri-apps/plugin-log"
import { toast } from "sonner"

import { text } from "./text"

/** Preserve nested causes in the log; native errors may also arrive as plain objects. */
export function errorDetails(error: unknown): string {
  const seen = new Set<unknown>()
  const describe = (value: unknown): string => {
    if (value instanceof Error) {
      if (seen.has(value)) return "[circular error cause]"
      seen.add(value)
      const detail = value.stack ?? value.message
      const fields = Object.fromEntries(
        ["method", "code", "data", "reason"].flatMap((key) => {
          const field = (value as unknown as Record<string, unknown>)[key]
          return field === undefined ? [] : [[key, field]]
        })
      )
      const structured = Object.keys(fields).length === 0 ? detail : `${detail}\nDetails: ${describe(fields)}`
      return value.cause === undefined ? structured : `${structured}\nCaused by: ${describe(value.cause)}`
    }
    if (typeof value === "string") return value
    if (value instanceof DOMException) return value.stack ?? `${value.name}: ${value.message}`
    if (value instanceof ArrayBuffer) return `ArrayBuffer (${value.byteLength} bytes)`
    if (value instanceof Event) return `${Object.prototype.toString.call(value)} (type: ${value.type})`
    try {
      const serialized = JSON.stringify(value)
      return serialized === "{}" ? `${Object.prototype.toString.call(value)} {}` : (serialized ?? String(value))
    } catch {
      return String(value)
    }
  }
  return describe(error)
}

export function logBackgroundError(context: string, error: unknown): void {
  void logError(`[${context}] ${errorDetails(error)}`).catch((failure) => console.error("[error-log]", failure))
}

/** Native and RPC errors can cross an IPC boundary as plain objects. */
export function errorMessage(error: unknown): string {
  const seen = new Set<object>()
  const message = (value: unknown): string | undefined => {
    if (typeof value === "string") return value.trim() ? value : undefined
    if (value === null || typeof value !== "object" || seen.has(value)) return undefined
    seen.add(value)
    const fields = value as Record<string, unknown>
    // Generic JSON-RPC errors carry the actionable failure in data.
    if (fields.code === -32603 && (fields.message === "Internal error" || fields.reason === "Internal error")) {
      const detail = message(fields.data)
      if (detail) return detail
    }
    return (
      message(fields.message) ??
      message(fields.detail) ??
      message(fields.details) ??
      message(fields.error) ??
      message(fields.cause) ??
      message(fields.data)
    )
  }
  return message(error) ?? text(error)
}

/** User-triggered failures keep readable notices and their original diagnostic context. */
export function reportActionError(context: string, error: unknown, options?: { suppressEmptyMessage?: boolean }): void {
  logBackgroundError(context, error)
  const message = errorMessage(error)
  if (options?.suppressEmptyMessage && (!message.trim() || message.trim() === "{}")) return
  const description =
    error !== null && typeof error === "object" && "description" in error && typeof error.description === "string"
      ? error.description
      : undefined
  if (description) toast.error(message, { description })
  else toast.error(message)
}

/** A stable notice per operation prevents concurrent startup failures from flooding the screen. */
export function reportBackgroundError(
  context: string,
  error: unknown,
  options: { message?: string; action?: { label: string; onClick: () => void } } = {}
): void {
  logBackgroundError(context, error)
  toast.error(options.message ?? errorMessage(error), {
    id: context,
    action: options.action
  })
}
