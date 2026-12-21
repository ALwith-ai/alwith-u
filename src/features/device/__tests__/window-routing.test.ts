import { beforeEach, expect, test, vi } from "bun:test"

import { renderHook, waitFor } from "@testing-library/react"

const prompt = vi.fn<(sessionId: string, blocks: unknown[]) => Promise<string>>()
await vi.mock("@/lib/client", () => ({ client: { prompt: (...args: Parameters<typeof prompt>) => prompt(...args) } }))
const listeners = new Map<string, (event: { payload: unknown }) => void>()
await vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: () => Promise.resolve("device-window")
}))
await vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "device-window" }) }))
await vi.mock("@tauri-apps/api/event", () => ({
  listen(name: string, handle: (event: { payload: unknown }) => void) {
    listeners.set(name, handle)
    return Promise.resolve(() => listeners.delete(name))
  },
  emitTo(_target: string, name: string, payload: unknown) {
    listeners.get(name)?.({ payload })
    return Promise.resolve()
  }
}))

const { sendDeviceRemark, sendDetachedDeviceRemark, useDeviceWindowContext } = await import("../window-routing")

beforeEach(() => {
  prompt.mockReset().mockResolvedValue("message-1")
  drafts.clear()
})

test("what a person said about the device's screen goes to its conversation with what they pointed at attached", async () => {
  const context =
    "指着“发送”\ndevice: iPhone 17 (ios, ABCD)\nelement: Button\nframe: x 100, y 200, width 200, height 100"
  await sendDeviceRemark("session-1", { text: "改成蓝色", context })
  expect(prompt).toHaveBeenCalledExactlyOnceWith("session-1", [
    { type: "text", text: "改成蓝色" },
    { type: "resource", resource: { uri: "device:screen", mimeType: "text/plain", text: context } }
  ])
})

test("a remark that could not be delivered is reported to whoever sent it", async () => {
  prompt.mockRejectedValue(new Error("offline"))
  await expect(sendDeviceRemark("session-1", { text: "改成蓝色", context: "指着这一处" })).rejects.toThrow("offline")
})

test("a selected region sends its PNG with the remark to the owning conversation", async () => {
  await sendDeviceRemark("simulator-owner", { text: "改为二十分钟", context: "区域", screenshot: "cG5n" })
  expect(prompt).toHaveBeenCalledExactlyOnceWith("simulator-owner", [
    { type: "text", text: "改为二十分钟" },
    { type: "resource", resource: { uri: "device:screen", mimeType: "text/plain", text: "区域" } },
    { type: "image", mimeType: "image/png", data: "cG5n" }
  ])
})

test("a detached device waits for its conversation and receives a failed admission", async () => {
  renderHook(useDeviceWindowContext)
  const acceptance = Promise.withResolvers<string>()
  prompt.mockReturnValue(acceptance.promise)
  const settled = vi.fn<(failure: unknown) => void>()
  const submission = sendDetachedDeviceRemark("owner", {
    text: "Adjust this",
    context: "Selected region",
    screenshot: "cG5n"
  }).then(
    () => settled(null),
    (failure: unknown) => settled(failure)
  )
  await waitFor(() =>
    expect(prompt).toHaveBeenCalledWith(
      "owner",
      expect.arrayContaining([{ type: "image", mimeType: "image/png", data: "cG5n" }])
    )
  )
  expect(settled).not.toHaveBeenCalled()
  acceptance.reject(new Error("Conversation unavailable"))
  await submission
  expect(settled).toHaveBeenCalledExactlyOnceWith(new Error("Conversation unavailable"))
})
import { drafts } from "@alwith/module-chat/conversation"
import { emitTo } from "@tauri-apps/api/event"

test("a detached simulator adds a capture to its session without opening or writing in another draft", async () => {
  renderHook(useDeviceWindowContext)
  drafts.set("other", { text: "Other draft", attachments: [], mentions: [], modelId: null })
  await emitTo("main", "device-window-capture", {
    sessionId: "owner",
    capture: { sessionId: "owner", name: "Screen.png", kind: "image", path: "/tmp/Screen.png", bytes: 42 },
    url: "asset://screen"
  })
  expect(drafts.get("owner")).toMatchObject({
    text: "",
    attachments: [{ mediaType: "image/png", filename: "Screen.png", url: "asset://screen" }]
  })
  expect(drafts.get("other")).toMatchObject({ text: "Other draft", attachments: [] })
  expect(prompt).not.toHaveBeenCalled()
})
