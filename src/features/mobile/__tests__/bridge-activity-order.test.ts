import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { RequestError } from "@agentclientprotocol/sdk/experimental/v2/unstable"
import { create } from "zustand"

const host = vi.hoisted(() => ({
  enable: vi.fn().mockResolvedValue(null),
  disable: vi.fn().mockResolvedValue(null),
  setting: vi.fn(() => false),
  subscribe: vi.fn<(listener: (keys: string[]) => void) => () => void>(() => () => {}),
  publish: vi
    .fn<(sessionIds: string[], titlePreviews: Record<string, string | null>) => Promise<void>>()
    .mockResolvedValue(undefined),
  listen: vi
    .fn<(event: string, callback: (message: { payload: unknown }) => void) => Promise<() => void>>()
    .mockResolvedValue(() => {}),
  promptResult: vi.fn().mockResolvedValue(null),
  sendPrompt: vi.fn()
}))
await vi.mock("@alwith/module-mobile/commands", () => ({
  commands: {
    mobileBridgeStart: host.enable,
    mobileBridgeStop: host.disable,
    bridgePromptResult: host.promptResult,
    bridgeMobileSessionIds: () => Promise.resolve([])
  }
}))
await vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }))
await vi.mock("@tauri-apps/api/event", () => ({ listen: host.listen }))
await vi.mock("@/bindings", () => ({ commands: { mobileSetActivitySessions: host.publish } }))
await vi.mock("@/lib/client", () => ({
  client: {
    state: { actions: [], connection: "ready", sessions: {}, sessionList: [], runStates: {} },
    store: { subscribe: vi.fn() }
  }
}))
await vi.mock("@/features/sessions/activity-order", () => ({
  useActivityOrder: create(() => ({ ids: ["older", "foreground", "newer"] }))
}))
await vi.mock("@/lib/settings-store", () => ({
  settingsStore: { get: host.setting, subscribe: host.subscribe },
  updateSettings: vi.fn()
}))
await vi.mock("@/lib/background-errors", () => ({ reportBackgroundError: vi.fn() }))
await vi.mock("../actions", async (original) => ({
  ...(await original<typeof import("../actions")>()),
  sendMobilePrompt: host.sendPrompt,
  respondMobilePermission: vi.fn()
}))
import { useActivityOrder } from "@/features/sessions/activity-order"
import { useChatWindowSurface, useMainWindowSurface } from "@/lib/chat-window-state"

import { initializeMobile } from "../bridge"
import { mobileTitlePreviews, useMobileSessionOrigins } from "../session-origins"

beforeEach(() => {
  host.publish.mockClear()
  vi.stubEnv("ALWITH_DEV1_MOBILE", undefined)
})
afterEach(() => vi.unstubAllEnvs())

test("registers session actions and keeps the phone's Activity order in sync", async () => {
  useMainWindowSurface.setState({ sessionId: "foreground", visible: true })
  await initializeMobile()
  expect(host.disable).toHaveBeenCalledTimes(1)
  const changed = host.subscribe.mock.calls.at(-1)?.[0]
  if (!changed) throw new Error("Missing mobile settings observer")
  host.setting.mockReturnValue(true)
  changed(["mobile.bridgeEnabled"])
  await vi.waitFor(() => expect(host.enable).toHaveBeenCalledTimes(1))
  host.setting.mockReturnValue(false)
  changed(["mobile.bridgeEnabled"])
  await vi.waitFor(() => expect(host.disable).toHaveBeenCalledTimes(2))
  expect(host.listen).toHaveBeenCalledWith("bridge:get-session-actions", expect.any(Function))
  expect(host.listen).toHaveBeenCalledWith("bridge:action-status", expect.any(Function))
  expect(host.listen).toHaveBeenCalledWith("bridge:action-response", expect.any(Function))
  expect(host.publish).toHaveBeenLastCalledWith(["foreground", "older", "newer"], {})
  useChatWindowSurface.setState({ sessionId: "newer", visible: true })
  await vi.waitFor(() => expect(host.publish).toHaveBeenLastCalledWith(["foreground", "newer", "older"], {}))
  useMainWindowSurface.setState({ visible: false })
  await vi.waitFor(() => expect(host.publish).toHaveBeenLastCalledWith(["newer", "older", "foreground"], {}))
  useActivityOrder.setState({ ids: ["older", "newer"] })
  await vi.waitFor(() => expect(host.publish).toHaveBeenLastCalledWith(["newer", "older"], {}))
  const count = host.publish.mock.calls.length
  useActivityOrder.setState({ ids: ["older", "newer"] })
  await Promise.resolve()
  expect(host.publish).toHaveBeenCalledTimes(count)

  const deliver = host.listen.mock.calls.find(([event]) => event === "bridge:send-prompt")?.[1]
  if (!deliver) throw new Error("Missing Mobile prompt listener")
  const address = { sessionId: "newer", deviceId: "phone", clientRequestId: "question/old-token/attempt" }
  deliver({ payload: { ...address, text: "An obsolete answer" } })
  await vi.waitFor(() =>
    expect(host.promptResult).toHaveBeenCalledWith(
      address.deviceId,
      address.sessionId,
      address.clientRequestId,
      "rejected",
      null,
      "Question is no longer available"
    )
  )
  expect(host.sendPrompt).not.toHaveBeenCalled()

  try {
    useMobileSessionOrigins.setState({ ids: new Set(["newer", "older"]) })
    host.sendPrompt.mockResolvedValueOnce("accepted-first")
    deliver({ payload: { ...address, clientRequestId: "first", text: "  \n First message \n More details" } })
    await vi.waitFor(() =>
      expect(host.publish).toHaveBeenLastCalledWith(["newer", "older"], { newer: "First message" })
    )
    host.sendPrompt.mockResolvedValueOnce("accepted-image")
    deliver({
      payload: { ...address, sessionId: "older", clientRequestId: "image", text: "", files: [{ url: "fixture" }] }
    })
    await vi.waitFor(() =>
      expect(host.publish).toHaveBeenLastCalledWith(["newer", "older"], { newer: "First message", older: null })
    )
    host.sendPrompt.mockResolvedValueOnce("accepted-follow-up")
    deliver({ payload: { ...address, clientRequestId: "follow-up", text: "Follow-up" } })
    await vi.waitFor(() =>
      expect(host.promptResult).toHaveBeenCalledWith(
        address.deviceId,
        address.sessionId,
        "follow-up",
        "accepted",
        "accepted-follow-up",
        null
      )
    )
    expect(useMobileSessionOrigins.getState().acceptedPreviews.get("newer")).toBe("First message")
  } finally {
    useMobileSessionOrigins.setState({ ids: new Set(), acceptedPreviews: new Map() })
  }
})

test("restores text previews without treating untitled mobile history as an image", () => {
  const rows = [
    { sessionId: "mobile", title: "First line\nBody", cwd: "/", updatedAt: null, archived: false },
    { sessionId: "untitled", title: null, cwd: "/", updatedAt: null, archived: false },
    { sessionId: "blank", title: "  ", cwd: "/", updatedAt: null, archived: false },
    { sessionId: "image", title: null, cwd: "/", updatedAt: null, archived: false },
    { sessionId: "desktop", title: "Desktop chat", cwd: "/", updatedAt: null, archived: false }
  ]
  const ids = new Set(["mobile", "untitled", "blank", "image"])
  expect(mobileTitlePreviews(rows, { ids, acceptedPreviews: new Map() })).toEqual(new Map([["mobile", "First line"]]))
  expect(mobileTitlePreviews(rows, { ids, acceptedPreviews: new Map([["image", null]]) })).toEqual(
    new Map([
      ["image", null],
      ["mobile", "First line"]
    ])
  )
})

test("rejects only confirmed pre-insertion cancellations and leaves ambiguous failures unknown", async () => {
  await initializeMobile()
  const deliver = host.listen.mock.calls.find(([event]) => event === "bridge:send-prompt")?.[1]
  if (!deliver) throw new Error("Missing Mobile prompt listener")
  const reason = "The prompt ended before Codex recorded the user message"
  const cases = [
    [RequestError.requestCancelled(undefined, reason), "rejected"],
    [RequestError.requestCancelled(undefined, "Session s was cancelled before the prompt was inserted"), "rejected"],
    [RequestError.requestCancelled(), "unknown"],
    [RequestError.internalError(undefined, reason), "unknown"],
    [new Error("Request cancelled: " + reason), "unknown"]
  ] as const
  for (const [index, [error, status]] of cases.entries()) {
    const clientRequestId = `attempt-${index}`
    host.sendPrompt.mockRejectedValueOnce(error)
    deliver({ payload: { sessionId: "s", deviceId: "phone", clientRequestId, text: "hello" } })
    await vi.waitFor(() =>
      expect(host.promptResult).toHaveBeenCalledWith(
        "phone",
        "s",
        clientRequestId,
        status,
        null,
        status === "rejected" ? "cancelled_before_insertion" : error.message
      )
    )
  }
})
