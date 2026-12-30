import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

import { SandboxesRow } from "../sandboxes-row"

const { invoke, request, auth, openMachineWindow, closeMachineWindow } = vi.hoisted(() => ({
  invoke: vi.fn(),
  request: vi.fn(),
  auth: { user: { user_uuid: "account-1" } as { user_uuid: string } | null },
  openMachineWindow: vi.fn(),
  closeMachineWindow: vi.fn()
}))
await vi.mock("@tauri-apps/api/core", () => ({ invoke }))
await vi.mock("@/features/auth/store", () => ({
  platformApiRequest: request,
  usePlatformAuth: (select: (state: typeof auth) => unknown) => select(auth)
}))
await vi.mock("@/features/machines/machine", () => ({ openMachineWindow, closeMachineWindow }))

const FINGERPRINT = "ab".repeat(32)
const INVITATION = `wss://127.0.0.1:9/acp#token=word&fingerprint=${FINGERPRINT}&name=Work`
const MACHINE = { id: FINGERPRINT.slice(0, 32), name: "Work", address: "127.0.0.1:9" }
const RUNNING = { id: "s1", name: "Work", state: "running", invitation: INVITATION }
const STOPPED = { id: "s1", name: "Work", state: "stopped", invitation: null }

/** The platform as it answers the account's sandboxes, by `METHOD path`. */
function platform(answers: Record<string, unknown>) {
  request.mockImplementation((path: string, method: string) => {
    const key = `${method} ${path}`
    return key in answers ? Promise.resolve(answers[key]) : Promise.reject(new Error(`ALwith HTTP 404 ${key}`))
  })
}

beforeEach(async () => {
  await initI18n("en")
  vi.clearAllMocks()
  auth.user = { user_uuid: "account-1" }
  invoke.mockImplementation((command: string) => Promise.resolve(command === "machines_add" ? [MACHINE] : null))
  openMachineWindow.mockResolvedValue(undefined)
  closeMachineWindow.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test("nothing is shown to nobody, nor where sandboxes are not offered", async () => {
  auth.user = null
  const signedOut = render(<SandboxesRow />)
  expect(signedOut.container).toBeEmptyDOMElement()
  expect(request).not.toHaveBeenCalled()
  cleanup()

  auth.user = { user_uuid: "account-1" }
  platform({})
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const notOffered = render(<SandboxesRow />)
  await waitFor(() => expect(request).toHaveBeenCalledWith("/api/v1/sandboxes", "GET"))
  expect(notOffered.container).toBeEmptyDOMElement()
})

test("a sandbox is added by its name", async () => {
  platform({ "GET /api/v1/sandboxes": [], "POST /api/v1/sandboxes": RUNNING })
  const view = render(<SandboxesRow />)
  const field = await waitFor(() => view.getByRole("textbox", { name: "Name of the sandbox" }))
  expect(view.getByRole("button", { name: "Add" })).toBeDisabled()
  fireEvent.change(field, { target: { value: " Work " } })
  fireEvent.click(view.getByRole("button", { name: "Add" }))
  await waitFor(() => expect(view.container).toHaveTextContent("Running"))
  expect(request).toHaveBeenCalledWith("/api/v1/sandboxes", "POST", { name: "Work" })
  expect(field).toHaveValue("")
})

test("opening a running sandbox adds it as a machine and opens its window", async () => {
  platform({ "GET /api/v1/sandboxes": [RUNNING] })
  const view = render(<SandboxesRow />)
  fireEvent.click(await waitFor(() => view.getByRole("button", { name: "Open" })))
  await waitFor(() => expect(openMachineWindow).toHaveBeenCalledWith(MACHINE))
  expect(invoke).toHaveBeenCalledWith("machines_add", { line: INVITATION })
  expect(request).toHaveBeenCalledTimes(1)
})

test("a stopped sandbox is run first, to open it and to pair a phone with it", async () => {
  platform({ "GET /api/v1/sandboxes": [STOPPED], "POST /api/v1/sandboxes/s1/start": RUNNING })
  const view = render(<SandboxesRow />)
  await waitFor(() => expect(view.container).toHaveTextContent("Stopped"))
  expect(view.queryByRole("img", { name: "Pairing code" })).toBeNull()
  fireEvent.click(view.getByRole("button", { name: "Pairing code" }))
  await waitFor(() => expect(view.getByRole("img", { name: "Pairing code" })).toBeVisible())
  expect(request).toHaveBeenCalledWith("/api/v1/sandboxes/s1/start", "POST")
  expect(view.container).toHaveTextContent("Running")
  expect(openMachineWindow).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole("button", { name: "Pairing code" }))
  expect(view.queryByRole("img", { name: "Pairing code" })).toBeNull()
})

test("a removed sandbox takes its machine and its window with it", async () => {
  platform({ "GET /api/v1/sandboxes": [RUNNING], "POST /api/v1/sandboxes/s1/remove": null })
  const view = render(<SandboxesRow />)
  fireEvent.click(await waitFor(() => view.getByRole("button", { name: "Remove" })))
  await waitFor(() => expect(view.queryByRole("button", { name: "Remove" })).toBeNull())
  expect(closeMachineWindow).toHaveBeenCalledWith(MACHINE.id)
  expect(invoke).toHaveBeenCalledWith("machines_remove", { id: MACHINE.id })
  expect(request).toHaveBeenCalledWith("/api/v1/sandboxes/s1/remove", "POST")
})

test("what the platform refuses is said", async () => {
  platform({ "GET /api/v1/sandboxes": [] })
  const view = render(<SandboxesRow />)
  const field = await waitFor(() => view.getByRole("textbox", { name: "Name of the sandbox" }))
  request.mockRejectedValue(new Error("an account has 3 sandboxes at most"))
  fireEvent.change(field, { target: { value: "Fourth" } })
  fireEvent.click(view.getByRole("button", { name: "Add" }))
  await waitFor(() => expect(view.getByRole("button", { name: "Add" })).toBeEnabled())
  expect(field).toHaveValue("Fourth")
})
