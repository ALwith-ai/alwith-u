import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { cleanup, fireEvent, renderHook, waitFor } from "@testing-library/react"

const ports = vi.hoisted(() => ({
  start: vi.fn(),
  refresh: vi.fn(),
  bundles: vi.fn(),
  ensure: vi.fn(),
  recover: vi.fn(),
  create: vi.fn()
}))
await vi.mock("@alwith/module-extension/tauri", () => ({
  createTauriExtensionRuntime: (options: unknown) => {
    ports.create(options)
    return {
      start: ports.start,
      refresh: ports.refresh,
      subscribe: () => () => {},
      snapshot: () => null,
      host: {}
    }
  }
}))
await vi.mock("@alwith/module-extension/react", () => ({ mountReact: vi.fn(), useHostSnapshot: () => ({}) }))
await vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "main" }) }))
await vi.mock("@/bindings", () => ({ commands: { extensionBundles: ports.bundles } }))
await vi.mock("../bundled", () => ({ ensureBundledExtensions: ports.ensure }))
await vi.mock("../capabilities", () => ({ createHostCapabilities: () => ({}) }))
await vi.mock("../capabilities/common", () => ({ commonCapabilities: {} }))
await vi.mock("../legacy/host", () => ({ createPluginHost: () => ({}), createLegacyHost: () => ({}) }))
await vi.mock("../ui", () => ({}))
await vi.mock("../startup-import-control", () => ({ refreshExtensions: ports.recover }))
await vi.mock("@/features/drive/plugin-bridge", () => ({ bindDrivePluginData: vi.fn() }))

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  ports.refresh.mockResolvedValue(undefined)
  ports.start.mockResolvedValue(undefined)
  ports.bundles.mockResolvedValue([])
  ports.ensure.mockResolvedValue(undefined)
  ports.recover.mockResolvedValue(undefined)
})
afterEach(cleanup)

test("window focus runs full recovery and unmount removes its listener", async () => {
  const { useExtensions } = await import("../use-extensions")
  const view = renderHook(() => useExtensions())
  await waitFor(() => expect(ports.ensure).toHaveBeenCalledOnce())
  fireEvent(window, new Event("focus"))
  expect(ports.recover).toHaveBeenCalledOnce()
  view.unmount()
  fireEvent(window, new Event("focus"))
  expect(ports.recover).toHaveBeenCalledOnce()
})

test("the application runtime retains support for the pre-0.5 extension API", async () => {
  const { extensionApiSupport } = await import("../api-support")
  const { getRuntime } = await import("../runtime")
  getRuntime()
  expect(ports.create).toHaveBeenCalledWith(expect.objectContaining(extensionApiSupport))
})

test.each(["service", "bundles"])(
  "host startup retries a failed %s and shares successful initialization",
  async (stage) => {
    const error = new Error("Startup unavailable")
    const failing = stage === "service" ? ports.start : ports.ensure
    failing.mockRejectedValueOnce(error)
    const { startExtensionRuntime } = await import("../runtime")
    await expect(startExtensionRuntime()).rejects.toBe(error)
    const first = startExtensionRuntime()
    expect(startExtensionRuntime()).toBe(first)
    await first
    expect(ports.start).toHaveBeenCalledTimes(2)
    expect(ports.ensure).toHaveBeenCalledTimes(stage === "service" ? 1 : 2)
    await startExtensionRuntime()
    expect(ports.start).toHaveBeenCalledTimes(2)
  }
)
