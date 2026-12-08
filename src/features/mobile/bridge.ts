import { commands as mobile } from "@alwith/module-mobile/commands"
import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

import { commands } from "@/bindings"
import { displayedActivityIds } from "@/features/sessions/activity-display-order"
import { useActivityOrder } from "@/features/sessions/activity-order"
import { reportBackgroundError } from "@/lib/background-errors"
import { useChatWindowSurface, useMainWindowSurface } from "@/lib/chat-window-state"
import { client } from "@/lib/client"
import { settingsStore, updateSettings } from "@/lib/settings-store"
import { text } from "@/lib/text"

import { type MobilePermission, type MobilePrompt, respondMobilePermission, sendMobilePrompt } from "./actions"
import { initializeSessionActions } from "./session-actions"

export const MOBILE_RELAY_URL = "wss://relay.alwith.ai/v1/ws"
export function mobileEnabled(): boolean {
  return settingsStore.get<boolean>("mobile.bridgeEnabled") ?? false
}
export async function setMobileEnabled(enabled: boolean): Promise<void> {
  if (enabled) await mobile.mobileBridgeStart({ relayUrl: MOBILE_RELAY_URL })
  else await mobile.mobileBridgeStop()
  await updateSettings({ "mobile.bridgeEnabled": enabled })
}

/** Main is the sole Codex owner, including sessions shown in the floating chat window. */
export async function initializeMobile(): Promise<void> {
  if (!isTauri()) return
  await listen<MobilePrompt>("bridge:send-prompt", ({ payload }) => {
    void (async () => {
      const retiredQuestion = payload.clientRequestId?.startsWith("question/") === true
      let messageId: string | null = null
      let failure = retiredQuestion ? "Question is no longer available" : null
      // A cached reply to the former question protocol must never become a new chat prompt.
      if (!retiredQuestion) {
        try {
          messageId = await sendMobilePrompt(client, payload)
        } catch (error: unknown) {
          failure = text(error)
          reportBackgroundError("mobile-prompt", error)
        }
      }
      if (payload.deviceId && payload.clientRequestId) {
        await mobile.bridgePromptResult({
          deviceId: payload.deviceId,
          sessionId: payload.sessionId,
          clientRequestId: payload.clientRequestId,
          status: retiredQuestion ? "rejected" : messageId ? "accepted" : "unknown",
          messageId,
          error: failure
        })
      }
    })().catch((error: unknown) => reportBackgroundError("mobile-receipt", error))
  })
  await listen<{ sessionId: string }>("bridge:cancel-session", ({ payload }) => {
    void client
      .cancel(payload.sessionId, "mobile")
      .catch((error: unknown) => reportBackgroundError("mobile-cancel", error))
  })
  await listen<MobilePermission>("bridge:permission-response", ({ payload }) =>
    respondMobilePermission(client, payload)
  )
  await listen<string>("bridge:error", ({ payload }) => {
    reportBackgroundError("mobile-bridge", new Error(payload))
  })
  await initializeSessionActions(client)
  let previous: string[] | null = null
  let sync: Promise<unknown> = Promise.resolve()
  const publishOrder = (): void => {
    const sessionIds = displayedActivityIds(
      useActivityOrder.getState().ids,
      useMainWindowSurface.getState(),
      useChatWindowSurface.getState()
    )
    const last = previous
    if (last?.length === sessionIds.length && sessionIds.every((id, i) => id === last[i])) return
    previous = sessionIds
    sync = sync
      .catch((error: unknown) => reportBackgroundError("mobile-activity", error))
      .then(() => commands.mobileSetActivitySessions({ sessionIds }))
    void sync.catch((error: unknown) => reportBackgroundError("mobile-activity", error))
  }
  useActivityOrder.subscribe(publishOrder)
  useMainWindowSurface.subscribe(publishOrder)
  useChatWindowSurface.subscribe(publishOrder)
  publishOrder()
  await sync
  if (mobileEnabled()) await mobile.mobileBridgeStart({ relayUrl: MOBILE_RELAY_URL })
}
