import { renderHook, waitFor } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"

import { usePreviewRefusal } from "../preview-request"

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_command: string, _payload: unknown) => {}),
  listeners: new Map<string, (event: { payload: unknown }) => void>()
}))
vi.mock("@tauri-apps/api/core", () => ({ invoke: tauri.invoke }))
vi.mock("@tauri-apps/plugin-log", () => ({ info: async () => {} }))
vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: (event: { payload: unknown }) => void) => {
    tauri.listeners.set(event, handler)
    return Promise.resolve(() => tauri.listeners.delete(event))
  }
}))

beforeEach(() => {
  tauri.invoke.mockClear()
  tauri.listeners.clear()
})

test("a page request is refused at once with the reason, and no longer after the document changes", async () => {
  const { unmount } = renderHook(() => usePreviewRefusal("Sign in to ALwith before opening a page"))
  await waitFor(() => expect(tauri.listeners.has("browser-preview-open")).toBe(true))
  tauri.listeners.get("browser-preview-open")!({ payload: { id: "request-1", url: "https://example.com/" } })
  expect(tauri.invoke).toHaveBeenCalledWith("cef_preview_ready", {
    id: "request-1",
    label: null,
    error: "Sign in to ALwith before opening a page"
  })
  unmount()
  await waitFor(() => expect(tauri.listeners.has("browser-preview-open")).toBe(false))
})
