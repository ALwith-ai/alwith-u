import type { CodexClient } from "@alwith/module-chat/client"
// Desktop notifications for state changes the user is not looking at.
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification"

import { useMainWindowSurface } from "@/lib/chat-window-state"
import i18n from "@/lib/i18n"

import { reportBackgroundError } from "./background-errors"

async function notify(title: string, body: string): Promise<void> {
  let granted = await isPermissionGranted()
  if (!granted) granted = (await requestPermission()) === "granted"
  if (granted) sendNotification({ title, body })
}

/** Fires when a session needs input or finishes a turn while the window is not focused or its chat is in the background. */
export function watchForNotifications(client: CodexClient): () => void {
  let previous = client.store.getState().sessions
  return client.store.subscribe((state) => {
    const current = state.sessions
    if (current === previous) return
    for (const [id, session] of Object.entries(current)) {
      const before = previous[id]
      // A focused window whose chat is collapsed beside a maximized preview is not looking at the conversation.
      if (!before || before.state === session.state || (document.hasFocus() && useMainWindowSurface.getState().visible))
        continue
      const title = session.title ?? i18n.t("sidebar.untitled")
      if (session.state === "requires_action")
        void notify(i18n.t("notify.needsInput"), title).catch((error: unknown) =>
          reportBackgroundError(`session-notification/${id}`, error)
        )
      else if (session.state === "idle" && before.state === "running" && !session.restoring)
        void notify(i18n.t("notify.finished"), title).catch((error: unknown) =>
          reportBackgroundError(`session-notification/${id}`, error)
        )
    }
    previous = current
  })
}
