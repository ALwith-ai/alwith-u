import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import type { WebviewWindow } from "@tauri-apps/api/webviewWindow"

const host = vi.hoisted(() => ({
  mac: false,
  existing: false,
  creationError: null as string | null,
  create: vi.fn<(label: string, options: ConstructorParameters<typeof WebviewWindow>[1]) => void>(),
  show: vi.fn(),
  focus: vi.fn(),
  attach: vi.fn(),
  emit: vi.fn()
}))
await vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => (host.mac ? "macos" : "windows") }))
await vi.mock("../platform", () => ({ isMac: () => host.mac }))
await vi.mock("../i18n", () => ({ default: { t: () => "Settings" } }))
await vi.mock("@/bindings", () => ({ commands: { attachWindowToMain: host.attach } }))
await vi.mock("@tauri-apps/api/event", () => ({ emitTo: host.emit }))
await vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: class {
    constructor(label: string, options: ConstructorParameters<typeof WebviewWindow>[1]) {
      host.create(label, options)
    }
    static getByLabel() {
      return Promise.resolve(host.existing ? { show: host.show, setFocus: host.focus } : null)
    }
    show = host.show
    setFocus = host.focus
    once(event: string, handler: (event: { payload: string }) => void) {
      return Promise.try(() => {
        if (event === (host.creationError === null ? "tauri://created" : "tauri://error"))
          handler({ payload: host.creationError ?? "" })
        return () => {}
      })
    }
  }
}))
import { openGamepadWindow, openSettingsWindow } from "../window-manager"

beforeEach(() => {
  vi.clearAllMocks()
  host.mac = false
  host.existing = false
  host.creationError = null
  document.documentElement.style.setProperty("--background", "white")
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillStyle: "",
    fillRect: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray([255, 255, 255, 255]) })
  } as unknown as CanvasRenderingContext2D)
})
afterEach(() => {
  vi.restoreAllMocks()
  document.documentElement.style.removeProperty("--background")
})

test("Windows settings retains native window decorations", async () => {
  await openSettingsWindow("general")
  expect(host.create).toHaveBeenCalledWith(
    "settings",
    expect.objectContaining({
      url: "/settings.html?tab=general",
      resizable: false,
      maximizable: false,
      minimizable: false
    })
  )
  expect(host.create.mock.calls[0]?.[1]?.decorations).not.toBe(false)
})

test("macOS settings retains its overlay title bar and starts hidden for native attachment", async () => {
  host.mac = true
  await openSettingsWindow()
  expect(host.create).toHaveBeenCalledWith(
    "settings",
    expect.objectContaining({
      hiddenTitle: true,
      titleBarStyle: "overlay",
      visible: false
    })
  )
})

test("reopening hidden Windows settings reuses the window and selects the requested tab", async () => {
  host.existing = true
  await openSettingsWindow("appearance")
  expect(host.create).not.toHaveBeenCalled()
  expect(host.show).toHaveBeenCalledOnce()
  expect(host.focus).toHaveBeenCalledOnce()
  expect(host.emit).toHaveBeenCalledWith("settings", "settings-change-tab", "appearance")
})

test("Gamepad opens Desktop's full-size dedicated window", async () => {
  await openGamepadWindow()
  expect(host.create).toHaveBeenCalledWith(
    "gamepad",
    expect.objectContaining({
      url: "/gamepad.html",
      title: "ALwith Gamepad",
      minWidth: 1250,
      minHeight: 750,
      minimizable: false,
      decorations: false,
      transparent: false
    })
  )
})

test("Gamepad reuses and focuses its existing window", async () => {
  host.existing = true
  await openGamepadWindow()
  expect(host.create).not.toHaveBeenCalled()
  expect(host.show).toHaveBeenCalledOnce()
  expect(host.focus).toHaveBeenCalledOnce()
})

test("Gamepad creation errors reject the menu action and allow retry", async () => {
  host.creationError = "Window creation unavailable"
  await expect(openGamepadWindow()).rejects.toThrow("Window creation unavailable")
  host.creationError = null
  await openGamepadWindow()
  expect(host.create).toHaveBeenCalledTimes(2)
})

test("reopening hidden macOS settings always shows and focuses the existing window", async () => {
  host.mac = true
  host.existing = true
  await openSettingsWindow("computer")
  await openSettingsWindow("computer")
  expect(host.attach).toHaveBeenCalledTimes(2)
  expect(host.show).toHaveBeenCalledTimes(2)
  expect(host.focus).toHaveBeenCalledTimes(2)
  expect(host.create).not.toHaveBeenCalled()
})
