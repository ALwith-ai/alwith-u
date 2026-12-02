import { commands, type ComputerPreview_Serialize, events } from "@alwith/module-computer/commands"
import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { useStore } from "zustand"

import { text } from "@/lib/text"

import { floatingPendingComputerCalls, pendingComputerCalls } from "./pending-calls"
import { ComputerPreviewCard } from "./preview-card"

// Native allows one subscription per webview. A delayed subscribe must not replace a newer one.
let subscribing = Promise.resolve()

export function SessionPreview({ sessionId }: { sessionId: string }) {
  const desktop = isTauri()
  const calls =
    desktop && getCurrentWebviewWindow().label === "chat" ? floatingPendingComputerCalls : pendingComputerCalls
  const pending = useStore(calls, (sessions) => sessions.includes(sessionId))
  return desktop && pending ? <ActivePreview key={sessionId} sessionId={sessionId} /> : null
}

/** Ephemeral frames are scoped to a visible conversation, never added to its history. */
function ActivePreview({ sessionId }: { sessionId: string }) {
  const [preview, setPreview] = useState<ComputerPreview_Serialize | null>(null)
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    const subscriptionId = crypto.randomUUID()
    let disposed = false
    let subscribed = false
    let unlisten: (() => void) | undefined
    const subscribe = async () => {
      unlisten = await events["computer:preview"].listen(({ payload }) => {
        if (!disposed && payload.subscriptionId === subscriptionId && payload.activity.sessionId === sessionId) {
          setPreview(payload)
        }
      })
      if (disposed) {
        unlisten()
        return
      }
      const request = subscribing.then(async () => {
        if (disposed) return
        await commands.subscribe({ sessionId, subscriptionId })
        if (disposed) await commands.unsubscribe({ subscriptionId })
        else subscribed = true
      })
      subscribing = request.catch(() => {})
      await request
    }
    void subscribe().catch((error: unknown) => {
      if (!disposed) toast.error(text(error))
    })
    return () => {
      disposed = true
      unlisten?.()
      if (subscribed) void commands.unsubscribe({ subscriptionId }).catch(() => {})
    }
  }, [sessionId])
  if (preview?.activity.sessionId !== sessionId || preview.activity.phase === "idle") return null
  const stop = async () => {
    setStopping(true)
    try {
      await commands.stopSession({ sessionId })
    } catch (error) {
      toast.error(text(error))
    } finally {
      setStopping(false)
    }
  }
  const focus = async () => {
    try {
      await commands.focus({ sessionId, revision: preview.activity.revision })
    } catch (error) {
      toast.error(text(error))
    }
  }
  return (
    <ComputerPreviewCard
      onFocus={() => void focus()}
      key={sessionId}
      preview={preview}
      stopping={stopping}
      onStop={() => void stop()}
    />
  )
}
