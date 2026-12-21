import { afterEach, expect, test, vi } from "bun:test"

import { invoke } from "@tauri-apps/api/core"

import { client } from "@/lib/client"
import { mockOf } from "@/test/mock-of"

import { prepareBrowserChat } from "../quick-chat-session"
import { useBrowserQuickChat } from "../quick-chat-state"

await vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }))
await vi.mock("@/lib/providers", () => ({ applyProvidersWhenIdle: vi.fn(async () => {}) }))
await vi.mock("@/lib/client", () => ({
  client: {
    connect: vi.fn(async () => {}),
    stopSession: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    isDraft: vi.fn(() => false),
    open: vi.fn(async () => {}),
    createQuickChat: vi.fn(() => Promise.resolve("new")),
    session: vi.fn(() => ({ cwd: "/quick-chats" }))
  }
}))
const original = useBrowserQuickChat.getState()
afterEach(() => {
  useBrowserQuickChat.setState(original, true)
  vi.clearAllMocks()
})

test("restoration uses the explicit browser conversation without taking main's draft slot", async () => {
  useBrowserQuickChat.setState({ sessionId: "browser", cwd: "/quick-chats" })
  await prepareBrowserChat()
  expect(mockOf(client, "open")).toHaveBeenCalledExactlyOnceWith("browser", "/quick-chats", {})
  expect(mockOf(client, "createQuickChat")).not.toHaveBeenCalled()
  expect(invoke).toHaveBeenLastCalledWith("cef_browser_quick_chat", { sessionId: "browser" })
})
test("new chat waits for the old Runtime session to stop before replacing and granting access", async () => {
  useBrowserQuickChat.setState({ sessionId: "old", cwd: "/quick-chats" })
  let finish = () => {}
  mockOf(client, "stopSession").mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const operation = prepareBrowserChat(true)
  await vi.waitFor(() => expect(mockOf(client, "stopSession")).toHaveBeenCalledWith("old"))
  expect(mockOf(client, "createQuickChat")).not.toHaveBeenCalled()
  expect(useBrowserQuickChat.getState().sessionId).toBe("old")
  expect(prepareBrowserChat(true)).toBe(operation)
  finish()
  await operation
  expect(mockOf(client, "createQuickChat")).toHaveBeenCalledExactlyOnceWith({
    draft: true,
    meta: { alwith: { inputMode: "chat", draft: true } }
  })
  expect(useBrowserQuickChat.getState().sessionId).toBe("new")
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ["cef_browser_quick_chat", { sessionId: null }],
    ["cef_browser_quick_chat", { sessionId: "new" }]
  ])
})

test("replacing an empty draft closes it and retries a failed native unlink without closing twice", async () => {
  useBrowserQuickChat.setState({ sessionId: "old-draft", cwd: "/quick-chats" })
  mockOf(client, "isDraft").mockReturnValueOnce(true)
  vi.mocked(invoke).mockRejectedValueOnce(Error("Unlink failed"))
  await expect(prepareBrowserChat(true)).rejects.toThrow("Unlink failed")
  expect(mockOf(client, "close")).toHaveBeenCalledExactlyOnceWith("old-draft")
  expect(mockOf(client, "stopSession")).not.toHaveBeenCalled()
  expect(mockOf(client, "createQuickChat")).not.toHaveBeenCalled()

  await prepareBrowserChat(true)
  expect(mockOf(client, "close")).toHaveBeenCalledTimes(1)
  expect(mockOf(client, "stopSession")).not.toHaveBeenCalled()
  expect(useBrowserQuickChat.getState().sessionId).toBe("new")
})
test("a failed stop leaves the old association and never creates a replacement", async () => {
  useBrowserQuickChat.setState({ sessionId: "old", cwd: "/quick-chats" })
  mockOf(client, "stopSession").mockRejectedValueOnce(Error("Stop failed"))
  await expect(prepareBrowserChat(true)).rejects.toThrow("Stop failed")
  expect(useBrowserQuickChat.getState().sessionId).toBe("old")
  expect(mockOf(client, "createQuickChat")).not.toHaveBeenCalled()
  expect(invoke).not.toHaveBeenCalled()
})
