import { appendComposerDraft, drafts, formatMentionUri, updateDraftAttachments } from "@alwith/module-chat/conversation"
import type { DeviceCapture, DeviceRemark } from "@alwith/module-device/preview"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { emitTo, listen } from "@tauri-apps/api/event"
import { WebviewWindow } from "@tauri-apps/api/webviewWindow"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { useEffect } from "react"
import { toast } from "sonner"

import { client } from "@/lib/client"

export const deviceSelections = new Map<string, string>()

export function addDeviceCapture(sessionId: string, capture: DeviceCapture, url: string): void {
  const image = capture.kind === "image"
  const source = image ? url : formatMentionUri({ kind: "file", absPath: capture.path })
  const mediaType = image ? "image/png" : capture.name.endsWith(".webm") ? "video/webm" : "video/mp4"
  if (!drafts.has(sessionId)) drafts.set(sessionId, { text: "", attachments: [], mentions: [], modelId: null })
  updateDraftAttachments(sessionId, (attachments) => [
    ...attachments,
    {
      id: crypto.randomUUID(),
      type: "file",
      mediaType,
      filename: capture.name,
      url: source,
      size: capture.bytes
    }
  ])
}

export async function focusDeviceWindow(sessionId: string): Promise<boolean> {
  if (!isTauri()) return false
  const label = await invoke<string | null>("device_window_find", { sessionId })
  if (!label) return false
  const window = await WebviewWindow.getByLabel(label)
  if (!window) throw Error("Device window closed during routing")
  await window.unminimize()
  await window.show()
  await window.setFocus()
  return true
}
export function useDeviceWindowReturn(sessionId: string | null, reveal: () => void) {
  useEffect(() => {
    if (!sessionId || !isTauri()) return
    const stop = listen<{ sessionId: string; deviceId?: string }>("device-window-returned", ({ payload }) => {
      if (payload.deviceId) deviceSelections.set(payload.sessionId, payload.deviceId)
      if (payload.sessionId === sessionId) reveal()
    })
    return () => {
      void stop.then((dispose) => dispose()).catch((error: unknown) => toast.error(String(error)))
    }
  }, [sessionId, reveal])
}
/**
 * Delivers what a person said about something on a device's screen to the conversation the device
 * belongs to, at once: their words, with what they pointed at attached as context.
 */
export async function sendDeviceRemark(sessionId: string, { text, context, screenshot }: DeviceRemark): Promise<void> {
  await client.prompt(sessionId, [
    { type: "text", text },
    { type: "resource", resource: { uri: "device:screen", mimeType: "text/plain", text: context } },
    ...(screenshot ? [{ type: "image" as const, mimeType: "image/png", data: screenshot }] : [])
  ])
}

type RemarkRequest = { id: string; from: string; sessionId: string; remark: DeviceRemark }
type RemarkReply = { id: string; error: string | null }

export async function sendDetachedDeviceRemark(sessionId: string, remark: DeviceRemark): Promise<void> {
  const id = crypto.randomUUID()
  const from = getCurrentWindow().label
  const result = Promise.withResolvers<void>()
  const stop = await listen<RemarkReply>(
    "device-window-remark-result",
    ({ payload }) => {
      if (payload.id !== id) return
      if (payload.error !== null) result.reject(new Error(payload.error))
      else result.resolve()
    },
    { target: { kind: "Window", label: from } }
  )
  const timer = setTimeout(
    () => result.reject(new Error("The conversation did not acknowledge the remark. Check it before sending again.")),
    120_000
  )
  try {
    await Promise.all([
      result.promise,
      emitTo("main", "device-window-remark", { id, from, sessionId, remark } satisfies RemarkRequest)
    ])
  } finally {
    clearTimeout(timer)
    stop()
  }
}

/** Auxiliary windows route draft updates to the single main-window conversation store. */
export function useDeviceWindowContext() {
  useEffect(() => {
    if (!isTauri()) return
    const stop = listen<{ sessionId: string; text: string }>("device-window-context", ({ payload }) =>
      appendComposerDraft(payload.sessionId, payload.text)
    )
    const stopCaptures = listen<{ sessionId: string; capture: DeviceCapture; url: string }>(
      "device-window-capture",
      ({ payload }) => addDeviceCapture(payload.sessionId, payload.capture, payload.url)
    )
    // A remark made in a device window of its own is delivered from here, where the conversation is.
    const stopRemarks = listen<RemarkRequest>("device-window-remark", ({ payload }) => {
      void (async () => {
        let error: string | null = null
        try {
          if ((await invoke<string | null>("device_window_find", { sessionId: payload.sessionId })) !== payload.from)
            throw new Error("The device window does not belong to this conversation")
          await sendDeviceRemark(payload.sessionId, payload.remark)
        } catch (failure) {
          error = failure instanceof Error ? failure.message : String(failure)
        }
        await emitTo(payload.from, "device-window-remark-result", { id: payload.id, error } satisfies RemarkReply)
      })().catch((error: unknown) => toast.error(String(error)))
    })
    return () => {
      for (const stopped of [stop, stopCaptures, stopRemarks])
        void stopped.then((dispose) => dispose()).catch((error: unknown) => toast.error(String(error)))
    }
  }, [])
}
