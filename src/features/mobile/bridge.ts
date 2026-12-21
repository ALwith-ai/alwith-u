import { commands as mobile } from "@alwith/module-mobile/commands"
import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

import { commands } from "@/bindings"
import { displayedActivityIds } from "@/features/sessions/activity-display-order"
import { useActivityOrder } from "@/features/sessions/activity-order"
import { reportBackgroundError } from "@/lib/background-errors"
import { useChatWindowSurface, useMainWindowSurface } from "@/lib/chat-window-state"
import { client } from "@/lib/client"
import type { Preferences } from "@/lib/preferences"
import { applyProvidersWhenIdle, resolveSessionModel } from "@/lib/providers"
import { settingsStore, updateSettings } from "@/lib/settings-store"
import { text } from "@/lib/text"

import {
  type MobilePermission,
  type MobilePrompt,
  MobilePromptNotDispatched,
  respondMobilePermission,
  sendMobilePrompt
} from "./actions"
import { createMobileChat, MobileChatModelUnavailable } from "./create-chat"
import { initializeSessionActions } from "./session-actions"
import {
  initializeMobileSessionOrigins,
  mobileTitlePreviews,
  recordAcceptedMobileTitle,
  useMobileSessionOrigins
} from "./session-origins"

export const MOBILE_RELAY_URL = "wss://relay.alwith.ai/v1/ws"
export function mobileEnabled(): boolean {
  return settingsStore.get<boolean>("mobile.bridgeEnabled") ?? false
}
export async function setMobileEnabled(enabled: boolean): Promise<void> {
  if (enabled) await mobile.mobileBridgeStart(MOBILE_RELAY_URL)
  else await mobile.mobileBridgeStop()
  await updateSettings({ "mobile.bridgeEnabled": enabled })
}

type MobileChatRequest = { deviceId: string; createRequestId: string }

async function handleCreateMobileChat(request: MobileChatRequest): Promise<void> {
  let status: "created" | "rejected" | "unknown" = "rejected"
  let sessionId: string | null = null
  let error: string | null = null
  try {
    await client.connect()
    const preferred = settingsStore.get<Preferences["modelSelections"]>("chat.modelSelections")?.main ?? null
    const model = resolveSessionModel(preferred, await applyProvidersWhenIdle())
    const cwd = await commands.mobileChatDirectory()
    status = "unknown"
    sessionId = await createMobileChat(client, cwd, model)
    status = "created"
  } catch (failure: unknown) {
    if (failure instanceof MobileChatModelUnavailable) status = "rejected"
    error = text(failure)
    reportBackgroundError("mobile-create-chat", failure)
  }
  await mobile.bridgeMobileChatCreateResult(request.deviceId, request.createRequestId, status, sessionId, error)
}

/** Main is the sole Codex owner, including sessions shown in the floating chat window. */
export async function initializeMobile(): Promise<void> {
  if (!isTauri()) return
  await listen<MobileChatRequest>("bridge:create-mobile-chat", ({ payload }) => {
    void handleCreateMobileChat(payload).catch((error: unknown) => reportBackgroundError("mobile-create-result", error))
  })
  await initializeMobileSessionOrigins()
  await listen<MobilePrompt>("bridge:send-prompt", ({ payload }) => {
    void (async () => {
      // A session the registry has not reported yet has no record.
      const existing = client.state.runStates[payload.sessionId] as (typeof client.state.runStates)[string] | undefined
      const wasDraft =
        existing?.reusableDraft !== false &&
        !client.state.sessionList.some((session) => session.sessionId === payload.sessionId)
      const retiredQuestion = payload.clientRequestId?.startsWith("question/") === true
      let messageId: string | null = null
      let rejected = retiredQuestion
      let failure = retiredQuestion ? "Question is no longer available" : null
      // A cached reply to the former question protocol must never become a new chat prompt.
      if (!retiredQuestion) {
        try {
          messageId = await sendMobilePrompt(client, payload)
        } catch (error: unknown) {
          rejected = error instanceof MobilePromptNotDispatched
          failure = text(error)
          reportBackgroundError("mobile-prompt", error)
        }
      }
      if (payload.deviceId && payload.clientRequestId) {
        await mobile.bridgePromptResult(
          payload.deviceId,
          payload.sessionId,
          payload.clientRequestId,
          rejected ? "rejected" : messageId ? "accepted" : "unknown",
          messageId,
          failure
        )
      }
      if (messageId && wasDraft) {
        void recordAcceptedMobileTitle(payload.sessionId, payload.text, Boolean(payload.files?.length)).catch(
          (error: unknown) => reportBackgroundError("mobile-title-preview", error)
        )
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
  let previous: string | undefined
  let sync: Promise<unknown> = Promise.resolve()
  const publishOrder = (): void => {
    const sessionIds = displayedActivityIds(
      useActivityOrder.getState().ids,
      useMainWindowSurface.getState(),
      useChatWindowSurface.getState()
    )
    const previews = mobileTitlePreviews(client.state.sessionList, useMobileSessionOrigins.getState())
    const titlePreviews = Object.fromEntries(
      sessionIds.filter((id) => previews.has(id)).map((id) => [id, previews.get(id) ?? null])
    )
    const signature = JSON.stringify([sessionIds, titlePreviews])
    if (signature === previous) return
    previous = signature
    sync = sync
      .catch((error: unknown) => reportBackgroundError("mobile-activity", error))
      .then(() => commands.mobileSetActivitySessions(sessionIds, titlePreviews))
    void sync.catch((error: unknown) => reportBackgroundError("mobile-activity", error))
  }
  client.store.subscribe((state, last) => {
    if (state.sessionList !== last.sessionList) publishOrder()
  })
  useMobileSessionOrigins.subscribe(publishOrder)
  useActivityOrder.subscribe(publishOrder)
  useMainWindowSurface.subscribe(publishOrder)
  useChatWindowSurface.subscribe(publishOrder)
  publishOrder()
  await sync
  if (mobileEnabled()) await mobile.mobileBridgeStart(MOBILE_RELAY_URL)
}
