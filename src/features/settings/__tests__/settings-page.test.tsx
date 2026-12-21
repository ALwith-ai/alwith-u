import { afterEach, beforeAll, expect, test, vi } from "bun:test"

import { cleanup, fireEvent, render, screen } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

await vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }))
await vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onCloseRequested: () => Promise.resolve(() => {}),
    hide: () => {
      return Promise.resolve()
    }
  })
}))
await vi.mock("@/features/mobile/mobile-section", () => ({ MobileSection: () => null }))
await vi.mock("@/features/drive/drive", () => ({ DriveSettings: () => null }))
await vi.mock("@/features/drive/use-drive-visible", () => ({ useDriveVisible: () => true }))
await vi.mock("@/features/extensions/runtime", () => ({ reportExtensionError: vi.fn() }))
await vi.mock("@/features/extensions/use-extensions", () => ({
  useExtensions: () => ({ host: { views: [] }, state: { native: null } })
}))
await vi.mock("@/features/extensions/extensions-section", () => ({ ExtensionsSection: () => null }))
await vi.mock("@/features/workspace/editor-settings-dialog", () => ({ EditorSettingsSection: () => null }))
await vi.mock("../sections/general-section", () => ({ GeneralSection: () => null }))
await vi.mock("../sections/appearance-section", () => ({ AppearanceSection: () => null }))
await vi.mock("../sections/account-section", () => ({ AccountSection: () => null }))
await vi.mock("../sections/provider-section", () => ({ ProviderSection: () => null }))
await vi.mock("../sections/voice-section", () => ({ VoiceSection: () => null }))
await vi.mock("../sections/computer-section", () => ({ ComputerSection: () => null }))
await vi.mock("../sections/about-section", () => ({ AboutSection: () => null }))

import { SettingsPage } from "../settings-page"

beforeAll(() => initI18n("en"))
afterEach(cleanup)

test("settings has no visible window or sidebar title and keeps navigation accessible", () => {
  render(<SettingsPage />)
  expect(screen.queryByText("Settings")).not.toBeInTheDocument()
  expect(screen.getAllByText("General")).toHaveLength(1)
  expect(screen.getByRole("navigation", { name: "Settings" })).toBeVisible()
  expect(screen.getByRole("region", { name: "General" })).toBeVisible()
})

test("changing settings sections updates the accessible content label and current navigation item", () => {
  render(<SettingsPage />)
  fireEvent.click(screen.getByRole("button", { name: "Appearance" }))
  expect(screen.getByRole("region", { name: "Appearance" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Appearance" })).toHaveAttribute("aria-current", "page")
  expect(screen.getByRole("button", { name: "General" })).not.toHaveAttribute("aria-current")
  expect(screen.getAllByText("Appearance")).toHaveLength(1)
})

test("mobile settings appear immediately before trackpad and open from navigation", () => {
  render(<SettingsPage />)
  const mobile = screen.getByRole("button", { name: "Mobile" })
  const trackpad = screen.getByRole("button", { name: "Trackpad" })
  expect(mobile.nextElementSibling).toBe(trackpad)
  fireEvent.click(mobile)
  expect(screen.getByRole("region", { name: "Mobile" })).toBeVisible()
  expect(mobile).toHaveAttribute("aria-current", "page")
  expect(screen.getByRole("button", { name: "General" })).not.toHaveAttribute("aria-current")
})

test("mobile settings keep direct links and select the navigation item", () => {
  window.history.replaceState(null, "", "/settings.html?tab=mobile")
  try {
    render(<SettingsPage />)
    expect(screen.getByRole("button", { name: "Mobile" })).toHaveAttribute("aria-current", "page")
    expect(screen.getByRole("region", { name: "Mobile" })).toBeVisible()
  } finally {
    window.history.replaceState(null, "", "/")
  }
})

test("explorer settings expose the global hidden-file switch", () => {
  render(<SettingsPage />)
  fireEvent.click(screen.getByRole("button", { name: "Explorer" }))
  expect(screen.getByRole("region", { name: "Explorer" })).toBeVisible()
  expect(screen.getByRole("switch", { name: "Show hidden files" })).toBeVisible()
})

test("settings navigation uses media and extension labels without an import entry", () => {
  render(<SettingsPage />)
  expect(screen.getByRole("button", { name: "Images & video" })).toBeVisible()
  expect(screen.getByRole("button", { name: "Extensions" })).toBeVisible()
  expect(screen.queryByRole("button", { name: "Import" })).not.toBeInTheDocument()
})
