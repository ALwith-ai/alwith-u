import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

import { MachinesRow } from "../machines-row"

const { invoke, openMachineWindow, closeMachineWindow } = vi.hoisted(() => ({
  invoke: vi.fn(),
  openMachineWindow: vi.fn(),
  closeMachineWindow: vi.fn()
}))
await vi.mock("@tauri-apps/api/core", () => ({ invoke }))
await vi.mock("@/features/machines/machine", () => ({ openMachineWindow, closeMachineWindow }))

const LINE = "wss://192.168.1.20:47317/acp#token=word&fingerprint=ab12&name=Studio"
const STUDIO = { id: "ab12", name: "Studio", address: "wss://192.168.1.20:47317/acp" }

beforeEach(async () => {
  await initI18n("en")
  vi.clearAllMocks()
  openMachineWindow.mockResolvedValue(undefined)
  closeMachineWindow.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test("a pasted address adds the machine it names, and the field is cleared for the next", async () => {
  invoke.mockImplementation((command: string) => Promise.resolve(command === "machines_add" ? [STUDIO] : []))
  const view = render(<MachinesRow />)
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("machines_list"))
  const add = view.getByRole("button", { name: "Add" })
  // Nothing is added from an empty field.
  expect(add).toBeDisabled()
  const field = view.getByRole("textbox", { name: "Address of the machine" })
  fireEvent.change(field, { target: { value: LINE } })
  fireEvent.click(add)
  await waitFor(() => expect(view.container).toHaveTextContent("Studio"))
  expect(invoke).toHaveBeenCalledWith("machines_add", { line: LINE })
  expect(field).toHaveValue("")
  // What is shown of it is its address, without what lets anyone in.
  expect(view.container).toHaveTextContent(STUDIO.address)
  expect(view.container).not.toHaveTextContent("token")
})

test("a machine opens in its own window, and removing it closes that window first", async () => {
  invoke.mockImplementation((command: string) => Promise.resolve(command === "machines_remove" ? [] : [STUDIO]))
  const view = render(<MachinesRow />)
  await waitFor(() => expect(view.container).toHaveTextContent("Studio"))
  fireEvent.click(view.getByRole("button", { name: "Open" }))
  await waitFor(() => expect(openMachineWindow).toHaveBeenCalledWith(STUDIO))
  fireEvent.click(view.getByRole("button", { name: "Remove" }))
  await waitFor(() => expect(view.container).not.toHaveTextContent("Studio"))
  expect(closeMachineWindow).toHaveBeenCalledWith("ab12")
  expect(invoke).toHaveBeenCalledWith("machines_remove", { id: "ab12" })
})
