import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { settingsFixture } from "@/lib/__tests__/settings-fixture"
import { initI18n } from "@/lib/i18n"

import { HostingRow } from "../hosting-row"

const { invoke, writeText } = vi.hoisted(() => ({ invoke: vi.fn(), writeText: vi.fn() }))
await vi.mock("@tauri-apps/api/core", () => ({ invoke }))
await vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText }))

const INVITATION = "wss://192.168.1.20:47317/acp#token=word&fingerprint=ab12"

beforeEach(async () => {
  await initI18n("en")
  vi.clearAllMocks()
  writeText.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test("off shows only the switch and asks the host nothing", () => {
  settingsFixture()
  const view = render(<HostingRow />)
  expect(view.getByRole("switch", { name: "Let other devices use this computer" })).not.toBeChecked()
  expect(view.queryByRole("textbox")).toBeNull()
  expect(invoke).not.toHaveBeenCalled()
})

test("turning it on stores the choice, applies it, and shows the address to copy", async () => {
  const fixture = settingsFixture()
  invoke.mockResolvedValue({ invitation: INVITATION, devices: 1, error: null })
  const view = render(<HostingRow />)
  fireEvent.click(view.getByRole("switch", { name: "Let other devices use this computer" }))
  await waitFor(() => expect(view.getByRole("textbox", { name: "Address" })).toHaveValue(INVITATION))
  expect(fixture.values.get("hosting.enabled")).toBe(true)
  expect(invoke).toHaveBeenCalledWith("hosting_apply")
  expect(view.container).toHaveTextContent("1 device connected")
  // The same line as a code a phone scans.
  expect(view.getByRole("img", { name: "Pairing code" })).toBeVisible()
  fireEvent.click(view.getByRole("button", { name: "Copy" }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(INVITATION))
})

test("turning it off applies that and hides the address", async () => {
  const fixture = settingsFixture({ "hosting.enabled": true })
  invoke.mockResolvedValue({ invitation: INVITATION, devices: 0, error: null })
  const view = render(<HostingRow />)
  await waitFor(() => expect(view.getByRole("textbox", { name: "Address" })).toHaveValue(INVITATION))
  expect(invoke).toHaveBeenCalledWith("hosting_status")
  invoke.mockResolvedValue({ invitation: null, devices: 0, error: null })
  fireEvent.click(view.getByRole("switch", { name: "Let other devices use this computer" }))
  await waitFor(() => expect(view.queryByRole("textbox")).toBeNull())
  expect(fixture.values.get("hosting.enabled")).toBe(false)
  expect(invoke).toHaveBeenCalledWith("hosting_apply")
})

test("a host that could not serve says why", async () => {
  settingsFixture({ "hosting.enabled": true })
  invoke.mockResolvedValue({ invitation: null, devices: 0, error: "0.0.0.0:47317: Address already in use" })
  const view = render(<HostingRow />)
  await waitFor(() => expect(view.getByRole("alert")).toHaveTextContent("Address already in use"))
  expect(view.queryByRole("textbox")).toBeNull()
})
