import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { settingsFixture } from "@/lib/__tests__/settings-fixture"
import { initI18n } from "@/lib/i18n"

import { HostingRow } from "../hosting-row"

const { invoke, writeText, chooseFolder } = vi.hoisted(() => ({
  invoke: vi.fn(),
  writeText: vi.fn(),
  chooseFolder: vi.fn()
}))
await vi.mock("@tauri-apps/api/core", () => ({ invoke }))
await vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText }))
await vi.mock("@/lib/choose-folder", () => ({ chooseFolder }))

const INVITATION = "wss://192.168.1.20:47317/acp#token=word&fingerprint=ab12"
const PHONE = { name: "Phone", folder: null, connected: true, invitation: INVITATION }
const NOTHING = { serving: true, devices: [], error: null }
const SWITCH = "Let other devices use this computer"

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
  expect(view.getByRole("switch", { name: SWITCH })).not.toBeChecked()
  expect(view.queryByRole("textbox")).toBeNull()
  expect(invoke).not.toHaveBeenCalled()
})

test("turning it on stores the choice and applies it, and nobody is let in yet", async () => {
  const fixture = settingsFixture()
  invoke.mockResolvedValue(NOTHING)
  const view = render(<HostingRow />)
  fireEvent.click(view.getByRole("switch", { name: SWITCH }))
  await waitFor(() => expect(view.getByRole("textbox", { name: "Name of the device" })).toBeVisible())
  expect(fixture.values.get("hosting.enabled")).toBe(true)
  expect(invoke).toHaveBeenCalledWith("hosting_apply")
  // No line to pair with exists before a device is added, and none is added without a name.
  expect(view.queryByRole("textbox", { name: "Address" })).toBeNull()
  expect(view.getByRole("button", { name: "Add" })).toBeDisabled()
})

test("a device is added by its name, and its own code is shown to scan or copy", async () => {
  settingsFixture({ "hosting.enabled": true })
  invoke.mockImplementation((command: string) =>
    Promise.resolve(command === "hosting_add_device" ? { ...NOTHING, devices: [PHONE] } : NOTHING)
  )
  const view = render(<HostingRow />)
  const field = await waitFor(() => view.getByRole("textbox", { name: "Name of the device" }))
  fireEvent.change(field, { target: { value: " Phone " } })
  fireEvent.click(view.getByRole("button", { name: "Add" }))
  await waitFor(() => expect(view.getByRole("textbox", { name: "Address" })).toHaveValue(INVITATION))
  expect(invoke).toHaveBeenCalledWith("hosting_add_device", { name: "Phone", folder: null })
  expect(field).toHaveValue("")
  expect(view.getByRole("img", { name: "Pairing code" })).toBeVisible()
  expect(view.container).toHaveTextContent("Connected · Whole computer")
  fireEvent.click(view.getByRole("button", { name: "Copy" }))
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(INVITATION))
})

test("a device is confined to the folder chosen for it", async () => {
  settingsFixture({ "hosting.enabled": true })
  const confined = { ...PHONE, name: "Tablet", folder: "/Users/me/Notes", connected: false }
  invoke.mockImplementation((command: string) =>
    Promise.resolve(command === "hosting_add_device" ? { ...NOTHING, devices: [confined] } : NOTHING)
  )
  chooseFolder.mockResolvedValue("/Users/me/Notes")
  const view = render(<HostingRow />)
  const field = await waitFor(() => view.getByRole("textbox", { name: "Name of the device" }))
  fireEvent.click(view.getByRole("button", { name: "Folder" }))
  await waitFor(() => expect(view.container).toHaveTextContent("/Users/me/Notes"))
  fireEvent.change(field, { target: { value: "Tablet" } })
  fireEvent.click(view.getByRole("button", { name: "Add" }))
  await waitFor(() => expect(view.container).toHaveTextContent("Not connected · /Users/me/Notes"))
  expect(invoke).toHaveBeenCalledWith("hosting_add_device", { name: "Tablet", folder: "/Users/me/Notes" })
})

test("a device is taken back by itself, and its code is hidden until asked for", async () => {
  settingsFixture({ "hosting.enabled": true })
  invoke.mockImplementation((command: string) =>
    Promise.resolve(command === "hosting_remove_device" ? NOTHING : { ...NOTHING, devices: [PHONE] })
  )
  const view = render(<HostingRow />)
  await waitFor(() => expect(view.container).toHaveTextContent("Phone"))
  expect(view.queryByRole("textbox", { name: "Address" })).toBeNull()
  fireEvent.click(view.getByRole("button", { name: "Pairing code" }))
  expect(view.getByRole("textbox", { name: "Address" })).toHaveValue(INVITATION)
  fireEvent.click(view.getByRole("button", { name: "Remove" }))
  await waitFor(() => expect(view.queryByRole("button", { name: "Remove" })).toBeNull())
  expect(invoke).toHaveBeenCalledWith("hosting_remove_device", { name: "Phone" })
})

test("turning it off applies that and hides the devices", async () => {
  const fixture = settingsFixture({ "hosting.enabled": true })
  invoke.mockResolvedValue({ ...NOTHING, devices: [PHONE] })
  const view = render(<HostingRow />)
  await waitFor(() => expect(view.container).toHaveTextContent("Phone"))
  expect(invoke).toHaveBeenCalledWith("hosting_status")
  invoke.mockResolvedValue({ serving: false, devices: [], error: null })
  fireEvent.click(view.getByRole("switch", { name: SWITCH }))
  await waitFor(() => expect(view.queryByRole("textbox")).toBeNull())
  expect(fixture.values.get("hosting.enabled")).toBe(false)
  expect(invoke).toHaveBeenCalledWith("hosting_apply")
})

test("a host that could not serve says why", async () => {
  settingsFixture({ "hosting.enabled": true })
  invoke.mockResolvedValue({ serving: false, devices: [], error: "0.0.0.0:47317: Address already in use" })
  const view = render(<HostingRow />)
  await waitFor(() => expect(view.getByRole("alert")).toHaveTextContent("Address already in use"))
  expect(view.queryByRole("textbox")).toBeNull()
})
