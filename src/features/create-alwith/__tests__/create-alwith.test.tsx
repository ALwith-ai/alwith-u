import { beforeEach, expect, test, vi } from "bun:test"

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const { invoke, save } = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn() }))
await vi.mock("@/bindings", () => ({ commands: { createAlwith: invoke } }))
await vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }))
await vi.mock("@tauri-apps/plugin-dialog", () => ({ save }))
await vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { CreateAlwith } from "../create-alwith"

beforeEach(() => {
  invoke.mockReset()
  save.mockReset()
  save.mockResolvedValue("/projects/my-buddy")
})

async function fill(onCreated = vi.fn()) {
  render(<CreateAlwith onCreated={onCreated} />)
  fireEvent.click(screen.getByRole("button", { name: "createAlwith.create" }))
  const dialog = await screen.findByRole("dialog")
  const view = within(dialog)
  fireEvent.change(view.getByLabelText("createAlwith.productName"), { target: { value: "My Buddy" } })
  fireEvent.change(view.getByLabelText("createAlwith.identifier"), { target: { value: "com.example.buddy" } })
  fireEvent.click(view.getByRole("button", { name: "createAlwith.chooseLocation" }))
  await waitFor(() => expect(view.getByLabelText("createAlwith.location")).toHaveValue("/projects/my-buddy"))
  return { form: dialog.querySelector("form")!, onCreated }
}

test("one submission opens exactly the generated project and does not duplicate an in-flight operation", async () => {
  let complete!: (directory: string) => void
  invoke.mockReturnValue(
    new Promise<string>((resolve) => {
      complete = resolve
    })
  )
  const { form, onCreated } = await fill()
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(invoke).toHaveBeenCalledWith("/projects/", "my-buddy", "My Buddy", "com.example.buddy", "alwith", null)
  await act(() => Promise.resolve(complete("/projects/my-buddy")))
  expect(onCreated).toHaveBeenCalledExactlyOnceWith("/projects/my-buddy")
})

test("a generation error is displayed without another invocation or opening a project", async () => {
  invoke.mockRejectedValue("The output directory already exists")
  const { form, onCreated } = await fill()
  fireEvent.submit(form)
  expect(await screen.findByRole("alert")).toHaveTextContent("The output directory already exists")
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(onCreated).not.toHaveBeenCalled()
  expect(screen.queryByRole("button", { name: /retry/i })).toBeNull()
})

test("bare chat explicitly disables ALwith integration", async () => {
  invoke.mockResolvedValue("/projects/my-buddy")
  const { form, onCreated } = await fill()
  fireEvent.click(screen.getByRole("radio", { name: "createAlwith.bareEdition" }))
  fireEvent.submit(form)
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce())
  expect(invoke).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.anything(),
    expect.anything(),
    "none",
    null
  )
})

test("the title bar closes the dialog without submitting the form", async () => {
  await fill()
  fireEvent.click(screen.getByRole("button", { name: "actions.close" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(invoke).not.toHaveBeenCalled()
})
