import { commands, type ComputerPreview_Serialize, events } from "@alwith/module-computer/commands"
import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { useStore } from "zustand"

import { RemoteChatClient } from "@/lib/chat-window-client"
import { client, useApp } from "@/lib/client"
import { text } from "@/lib/text"

import {
  computerPreviewSessions,
  floatingComputerPreviewSessions,
  floatingPendingComputerCalls,
  pendingComputerCalls,
  stopComputerPreview
} from "./pending-calls"
import { ComputerPreviewCard } from "./preview-card"

// Native allows one subscription per webview. A delayed subscribe must not replace a newer one.
let subscribing = Promise.resolve()

export function SessionPreview({ sessionId }: { sessionId: string }) {
  const desktop = isTauri()
  const floating = desktop && getCurrentWebviewWindow().label === "chat"
  const visible = useStore(floating ? floatingComputerPreviewSessions : computerPreviewSessions, (ids) =>
    ids.includes(sessionId)
  )
  const pending = useStore(floating ? floatingPendingComputerCalls : pendingComputerCalls, (ids) =>
    ids.includes(sessionId)
  )
  const run = useApp((state) => state.runStates[sessionId]?.state)
  const status = run === "requires_action" ? "waitingUser" : pending ? null : "thinking"
  return desktop && visible ? <ActivePreview key={sessionId} sessionId={sessionId} status={status} /> : null
}

/** Ephemeral frames are scoped to a visible conversation, never added to its history. */
function ActivePreview({ sessionId, status }: { sessionId: string; status: "thinking" | "waitingUser" | null }) {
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
          setPreview((previous) => ({
            ...payload,
            activity: payload.frame ? payload.activity : { ...payload.activity, target: null },
            // Keep the last image during tool gaps and ownership handoff, without stale input authority.
            frame: payload.frame ?? (previous?.frame ? { ...previous.frame, cursor: null } : null)
          }))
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
  if (preview?.activity.sessionId !== sessionId) return null
  const stop = async () => {
    setStopping(true)
    try {
      await (client instanceof RemoteChatClient
        ? client.stopComputerPreview(sessionId)
        : stopComputerPreview(sessionId))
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
      status={status}
      stopping={stopping}
      onStop={() => void stop()}
    />
  )
}
