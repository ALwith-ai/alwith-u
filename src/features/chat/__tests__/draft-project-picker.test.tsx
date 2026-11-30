import { projectContext } from "@alwith/module-chat/testing"
import * as dialog from "@tauri-apps/plugin-dialog"
import { act, fireEvent, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { client } from "@/lib/client"
import { initI18n } from "@/lib/i18n"

import { DraftProjectPicker } from "../draft-project-picker"

// Package exports are frozen ESM namespaces; mock the module so the export can be spied on.
vi.mock("@tauri-apps/plugin-dialog", async (importOriginal) => ({ ...(await importOriginal<object>()), open: vi.fn() }))

await initI18n("en")
const originalContext = client.state.projectContext
const refreshProjectContext = vi.fn(() => Promise.resolve(projectContext()))
beforeEach(() => {
  vi.spyOn(client, "connect").mockResolvedValue()
  vi.spyOn(client, "refreshProjectContext").mockImplementation(refreshProjectContext)
  refreshProjectContext.mockClear()
  client.store.setState({ projectContext: projectContext() })
})
afterEach(() => client.store.setState({ projectContext: originalContext }))
afterEach(() => vi.restoreAllMocks())

test("parent updates reuse the project list until its directory inputs change", async () => {
  let reads = 0
  const recent = ["/tmp/recent"]
  Object.defineProperty(recent, 0, {
    get: () => {
      reads++
      return "/tmp/recent"
    }
  })
  const onChange = vi.fn()
  const view = render(<DraftProjectPicker cwd="/tmp/current" recentProjects={recent} onChange={onChange} />)
  await waitFor(() => expect(view.getByRole("button", { name: "Work outside a project" })).toBeEnabled())
  reads = 0
  view.rerender(<DraftProjectPicker cwd="/tmp/current" recentProjects={recent} onChange={onChange} preparing />)
  expect(reads).toBe(0)
  view.rerender(<DraftProjectPicker cwd="/tmp/current" recentProjects={["/tmp/new"]} onChange={onChange} />)
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "current" }))))
  expect(view.getByRole("menuitemradio", { name: "new" })).toBeVisible()
  expect(view.queryByRole("menuitemradio", { name: "recent" })).toBeNull()
})

test("project preparation keeps the folder and hover-clear icons without a spinner", async () => {
  const onChange = vi.fn()
  const view = render(<DraftProjectPicker cwd="/tmp/current" recentProjects={[]} onChange={onChange} preparing />)
  const picker = view.container.querySelector(".chat-project-picker")
  expect(picker).toHaveAttribute("aria-busy", "true")
  expect(picker?.querySelector(".lucide-loader-circle")).toBeNull()
  expect(picker?.querySelector(".lucide-folder-closed")).toBeVisible()
  expect(picker?.querySelector(".lucide-x")).not.toBeNull()
  await waitFor(() => expect(view.getByRole("button", { name: "Work outside a project" })).toBeEnabled())
  expect(view.getByRole("button", { name: "current" })).toBeEnabled()
  view.rerender(<DraftProjectPicker cwd="/tmp/current" recentProjects={[]} onChange={onChange} />)
  expect(picker).toHaveAttribute("aria-busy", "false")
  expect(picker?.querySelector(".lucide-loader-circle")).toBeNull()
  expect(picker?.querySelector(".lucide-folder-closed")).toBeVisible()
  view.rerender(<DraftProjectPicker cwd={null} recentProjects={[]} onChange={onChange} preparing />)
  expect(picker?.querySelector(".lucide-loader-circle")).toBeNull()
  expect(picker?.querySelector(".lucide-folder-closed")).toBeVisible()
  expect(onChange).not.toHaveBeenCalled()
})

test("project picker pins the current directory once, marks it selected and reports a new choice", async () => {
  const chosen: Array<string | null> = []
  const view = render(
    <DraftProjectPicker
      cwd="/tmp/current"
      recentProjects={["/tmp/recent", "/tmp/current"]}
      onChange={(cwd) => chosen.push(cwd)}
    />
  )
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "current" }))))
  const projects = view.getAllByRole("menuitemradio")
  expect(projects).toHaveLength(2)
  expect(projects[0]?.textContent).toBe("current")
  expect(projects[0]?.getAttribute("aria-checked")).toBe("true")
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitemradio", { name: "recent" }))))
  expect(chosen).toEqual(["/tmp/recent"])
  await waitFor(() => expect(view.queryByRole("menu")).toBeNull())
})

test("canceling the directory dialog keeps a draft without a project", async () => {
  const open = vi.spyOn(dialog, "open").mockResolvedValue(null)
  const chosen: Array<string | null> = []
  try {
    const view = render(<DraftProjectPicker cwd={null} recentProjects={[]} onChange={(cwd) => chosen.push(cwd)} />)
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Select project" }))))
    expect(view.queryAllByRole("menuitemradio")).toHaveLength(0)
    expect(view.getAllByRole("menuitem")).toHaveLength(1)
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitem"))))
    expect(open).toHaveBeenCalledWith({ directory: true, multiple: false, defaultPath: undefined })
    expect(chosen).toEqual([])
  } finally {
    open.mockRestore()
  }
})

test("outside-project selection resolves to the host default and hides it from recent projects", async () => {
  const onChange = vi.fn()
  const view = render(
    <DraftProjectPicker
      cwd="/tmp/current"
      recentProjects={["/Users/mac/Documents/ALwith", "/tmp/recent"]}
      onChange={onChange}
    />
  )
  await act(async () => {})
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "current" }))))
  expect(view.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["current", "recent"])
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitem", { name: "Work outside a project" }))))
  expect(onChange).toHaveBeenCalledWith(null)
  expect(refreshProjectContext).toHaveBeenCalledWith(true)
  view.rerender(
    <DraftProjectPicker
      cwd="/Users/mac/Documents/ALwith"
      recentProjects={["/Users/mac/Documents/ALwith"]}
      onChange={onChange}
    />
  )
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Select project" }))))
  expect(view.queryAllByRole("menuitemradio")).toHaveLength(0)
  expect(view.queryByRole("menuitem", { name: "Work outside a project" })).toBeNull()
})

test("the project icon exits directly without opening the project menu", async () => {
  const onChange = vi.fn()
  const view = render(<DraftProjectPicker cwd="/tmp/current" recentProjects={[]} onChange={onChange} />)
  const clear = view.getByRole("button", { name: "Work outside a project" })
  await waitFor(() => expect(clear).toBeEnabled())
  fireEvent.click(clear)
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null)
  expect(view.queryByRole("menu")).toBeNull()
  expect(view.container.querySelector("button button")).toBeNull()
  view.rerender(<DraftProjectPicker cwd="/Users/mac/Documents/ALwith" recentProjects={[]} onChange={onChange} />)
  expect(view.queryByRole("button", { name: "Work outside a project" })).toBeNull()
  expect(view.getByRole("button", { name: "Select project" })).toBeVisible()
})

test("the project icon waits for the host default before allowing an exit", async () => {
  const directory = Promise.withResolvers<ReturnType<typeof projectContext>>()
  refreshProjectContext.mockReturnValueOnce(directory.promise)
  const onChange = vi.fn()
  const view = render(<DraftProjectPicker cwd="/tmp/current" recentProjects={[]} onChange={onChange} />)
  const clear = view.getByRole("button", { name: "Work outside a project" })
  expect(clear).toBeDisabled()
  fireEvent.click(clear)
  expect(onChange).not.toHaveBeenCalled()
  await act(() => Promise.resolve(directory.resolve(projectContext())))
  expect(clear).toBeEnabled()
  fireEvent.click(clear)
  expect(onChange).toHaveBeenCalledExactlyOnceWith(null)
})

test("project choices exclude quick-chat directories but retain temporary workspaces", async () => {
  const onChange = vi.fn()
  const view = render(
    <DraftProjectPicker
      cwd="/private/var/folders/example/T/current"
      recentProjects={[
        "/Users/mac/Documents/Codex/project",
        "/Users/mac/Documents/ALwith",
        "/var/folders/example/T/project",
        String.raw`C:\Users\Alice\AppData\Local\Temp\project`,
        String.raw`C:\Windows\Temp\project`,
        String.raw`D:\Scratch\project`,
        "/work/recent",
        "/Users/mac/Documents/ALwith U",
        "/Users/mac/Documents/ALwith/real-project",
        "/var/folders-other/ordinary"
      ]}
      onChange={onChange}
    />
  )
  try {
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "current" }))))
    expect(view.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "current",
      "project",
      "project",
      "project",
      "project",
      "recent",
      "ALwith U",
      "real-project",
      "ordinary"
    ])
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitemradio", { name: "recent" }))))
    expect(onChange.mock.calls[0]?.[0]).toBe("/work/recent")
  } finally {
    view.unmount()
  }
})

test("registered projects sharing the quick-chat directory remain selectable by identity", async () => {
  const context = projectContext()
  context.projects = ["alwith-a", "alwith-b"].map((id) => ({
    id,
    name: id,
    roots: [{ path: context.chatDirectory }],
    metadata: {},
    createdAt: 0,
    updatedAt: 0,
    recencyAt: null
  }))
  client.store.setState({ projectContext: context })
  const onChange = vi.fn()
  const view = render(
    <DraftProjectPicker cwd={context.chatDirectory} projectId="alwith-b" recentProjects={[]} onChange={onChange} />
  )
  await act(async () => fireEvent.click(view.getByRole("button", { name: "alwith-b" })))
  expect(view.getByRole("menuitemradio", { name: "alwith-b" })).toHaveAttribute("aria-checked", "true")
  fireEvent.click(view.getByRole("menuitemradio", { name: "alwith-a" }))
  expect(onChange).toHaveBeenLastCalledWith(context.chatDirectory, "alwith-a")
  fireEvent.click(view.getByRole("button", { name: "Work outside a project" }))
  expect(onChange).toHaveBeenLastCalledWith(null)
})
