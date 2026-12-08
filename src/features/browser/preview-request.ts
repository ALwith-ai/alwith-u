import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { info } from "@tauri-apps/plugin-log"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { reportBackgroundError } from "@/lib/background-errors"

export interface PreviewRequest {
  id: string
  url: string
  sessionId?: string
}

export function tracePreview(
  id: string,
  stage: "ui-received" | "guest-requested" | "guest-returned" | "guest-failed" | "ack-requested"
) {
  void info(`[browser/open] request_id=${id} stage=${stage}`).catch(console.error)
}

export function usePreviewRequest(enabled: boolean, show: () => void) {
  const [request, setRequest] = useState<PreviewRequest>()
  useEffect(() => {
    if (!enabled) return
    let disposed = false
    const subscription = listen<PreviewRequest>("browser-preview-open", ({ payload }) => {
      if (disposed) return
      tracePreview(payload.id, "ui-received")
      setRequest(payload)
      show()
    })
    const focusSubscription = listen("browser-tab-focus", () => {
      if (!disposed) show()
    })
    const popupSubscription = listen("browser-popup-created", () => {
      if (!disposed) show()
    })
    // A page an extension opened waits for the pane to take it.
    const requestedSubscription = listen("browser-open-tab", () => {
      if (!disposed) show()
    })
    void requestedSubscription.catch((error) => toast.error(String(error)))
    void popupSubscription.catch((error) => toast.error(String(error)))
    void focusSubscription.catch((error) => toast.error(String(error)))
    void subscription.catch((error) => toast.error(String(error)))
    return () => {
      disposed = true
      void requestedSubscription.then((unlisten) => unlisten()).catch(() => {})
      void popupSubscription.then((unlisten) => unlisten()).catch(() => {})
      void focusSubscription.then((unlisten) => unlisten()).catch(() => {})
      void subscription.then((unlisten) => unlisten()).catch(() => {})
    }
  }, [enabled, show])
  return request
}

/** Answers page requests at once while the main document shows no browser, so that the caller is not left waiting. */
export function usePreviewRefusal(reason: string) {
  useEffect(() => {
    const subscription = listen<PreviewRequest>("browser-preview-open", ({ payload }) => {
      tracePreview(payload.id, "ui-received")
      void invoke("cef_preview_ready", { id: payload.id, label: null, error: reason }).catch((error: unknown) =>
        reportBackgroundError("browser/preview-refusal", error)
      )
    })
    void subscription.catch((error: unknown) => reportBackgroundError("browser/preview-refusal", error))
    return () => {
      void subscription.then((unlisten) => unlisten()).catch(() => {})
    }
  }, [reason])
}
