import { afterEach, expect, test, vi } from "bun:test"

import { act, cleanup, renderHook, waitFor } from "@testing-library/react"

import { useRunningApps } from "../use-running-apps"

const mocks = vi.hoisted(() => ({
  browser: vi.fn(() => Promise.resolve({ name: "Google Chrome", bundle_id: "com.google.Chrome" })),
  read: vi.fn(),
  running: vi.fn(),
  error: vi.fn(),
  focus: null as null | (() => void)
}))
await vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }))
await vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onFocusChanged: (callback: () => void) => {
      mocks.focus = callback
      return Promise.resolve(() => {})
    }
  })
}))
await vi.mock("@alwith/module-installed-apps/commands", () => ({
  commands: {
    defaultBrowser: mocks.browser,
    readAppsInfo: mocks.read,
    isAppRunning: mocks.running
  }
}))
await vi.mock("@/features/vibemon/display-error", () => ({ reportVibemonError: mocks.error }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const chrome = { name: "Google Chrome", bundle_id: "com.google.Chrome", icon: "data:image/png;base64,test" }
const lark = { name: "Lark", bundle_id: "com.lark", icon: null }

test("shows only running applications in browser-first order and retains native icons", async () => {
  mocks.read.mockImplementation((names: string[]) => Promise.resolve(names[0] === "Google Chrome" ? [chrome] : [lark]))
  mocks.running.mockImplementation((bundleId: string) => Promise.resolve(bundleId === chrome.bundle_id))
  const { result } = renderHook(() => useRunningApps(true))
  await waitFor(() => expect(result.current).toEqual([chrome]))
  mocks.running.mockResolvedValue(true)
  act(() => mocks.focus?.())
  await waitFor(() => expect(result.current).toEqual([chrome, lark]))
  mocks.running.mockResolvedValue(false)
  act(() => mocks.focus?.())
  await waitFor(() => expect(result.current).toEqual([]))
})

test("deduplicates browser and communication candidates by native identity", async () => {
  mocks.read.mockResolvedValue([chrome])
  mocks.running.mockResolvedValue(true)
  const { result } = renderHook(() => useRunningApps(true))
  await waitFor(() => expect(result.current).toEqual([chrome]))
  expect(mocks.running).toHaveBeenCalledTimes(1)
})
