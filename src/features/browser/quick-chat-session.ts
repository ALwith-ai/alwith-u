import { invoke } from "@tauri-apps/api/core"

import { client } from "@/lib/client"

import { useBrowserQuickChat } from "./quick-chat-state"

/** Serializes creation, restoration and replacement without borrowing either window's draft slot. */
let pending: Promise<void> | null = null
let stoppedSessionId: string | null = null
export function prepareBrowserChat(replace = false): Promise<void> {
  if (pending) return pending
  pending = (async () => {
    await client.connect()
    const previous = useBrowserQuickChat.getState()
    if (previous.sessionId !== null && (replace || stoppedSessionId === previous.sessionId)) {
      if (stoppedSessionId !== previous.sessionId) {
        // Closing drops the local draft but does not delete a transcript if a send won the race.
        if (client.isDraft(previous.sessionId)) await client.close(previous.sessionId)
        else await client.stopSession(previous.sessionId)
        stoppedSessionId = previous.sessionId
      }
      await invoke("cef_browser_quick_chat", { sessionId: null })
      useBrowserQuickChat.setState({ sessionId: null, cwd: null })
      stoppedSessionId = null
    }
    const current = useBrowserQuickChat.getState()
    if (current.sessionId !== null) {
      if (current.cwd === null) throw Error("Browser conversation has no directory")
      await client.open(current.sessionId, current.cwd, {})
    } else {
      // Browser chats are independent quick chats, without changing either window's draft slot.
      const id = await client.createQuickChat({
        draft: true,
        meta: { alwith: { inputMode: "chat", draft: true } }
      })
      useBrowserQuickChat.setState({
        sessionId: id,
        cwd: client.session(id).cwd
      })
    }
    await invoke("cef_browser_quick_chat", {
      sessionId: useBrowserQuickChat.getState().sessionId
    })
  })().finally(() => {
    pending = null
  })
  return pending
}
