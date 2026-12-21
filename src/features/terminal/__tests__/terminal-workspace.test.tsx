import { beforeEach, expect, test, vi } from "bun:test"

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

import { DeviceWorkspaceMenu } from "@/features/device/device-workspace"
import { WorkspaceContext } from "@/features/workspace/context"
import { PanelControlsContext } from "@/features/workspace/panel-controls-context"

import { TerminalWorkspaceMenuItem, TerminalWorkspacePane } from "../terminal-workspace"

const mocks = vi.hoisted(() => ({
  directory: vi.fn(),
  subscribeSession: vi.fn(),
  capabilities: vi.fn(),
  openPane: vi.fn(),
  list: vi.fn<() => Promise<{ terminalId: string }[]>>(),
  snapshot: vi.fn<() => Promise<{ terminalId: string } | null>>(),
  activate: vi.fn(),
  register: vi.fn(),
  close: vi.fn(),
  restore: vi.fn(),
  remember: vi.fn()
}))
await vi.mock("@alwith/module-terminal/tauri", () => ({
  terminalClient: {
    directory: mocks.directory,
    subscribeSession: mocks.subscribeSession,
    capabilities: mocks.capabilities,
    list: mocks.list,
    snapshot: mocks.snapshot,
    activate: mocks.activate,
    register: mocks.register,
    close: mocks.close
  }
}))
await vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }))
await vi.mock("@/features/device/window-routing", () => ({
  deviceSelections: new Map<string, string>(),
  sendDeviceRemark: vi.fn()
}))
await vi.mock("@/features/pointing/point-remark-input", () => ({
  PointRemarkInput: () => null
}))
await vi.mock("@/lib/client", () => ({ client: {} }))
await vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "dark" })
}))
await vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key })
}))
await vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: "main" })
}))
await vi.mock("../view-preferences", () => ({
  rememberTerminalViews: mocks.remember,
  restoreTerminalViews: mocks.restore
}))
await vi.mock("@alwith/module-terminal/react", () => ({
  TerminalView: ({ snapshot, autoFocus }: { snapshot: { terminalId: string }; autoFocus: boolean }) => (
    <div data-testid="terminal-view" data-focus={autoFocus}>
      {snapshot.terminalId}
    </div>
  )
}))
let notify: () => Promise<void>
const unsubscribe = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  mocks.directory.mockImplementation(async () => ({
    entries: await mocks.list(),
    activeId: (await mocks.snapshot())?.terminalId ?? null
  }))
  mocks.subscribeSession.mockImplementation((_session: string, listener: (value: unknown) => void) => {
    notify = async () => listener(await mocks.directory())
    void notify()
    return unsubscribe
  })
  mocks.restore.mockResolvedValue(null)
})
function mount() {
  const view = render(
    <WorkspaceContext.Provider
      value={{
        visible: false,
        toggle: vi.fn(),
        openFile: vi.fn(),
        openProject: vi.fn(),
        revealEntry: vi.fn(),
        openPane: mocks.openPane
      }}
    >
      <DeviceWorkspaceMenu>
        <TerminalWorkspaceMenuItem />
      </DeviceWorkspaceMenu>
    </WorkspaceContext.Provider>
  )
  fireEvent.click(view.getByRole("button", { name: "actions.more" }))
  return view
}
test("opening the workspace menu shows the terminal entry immediately without querying native capabilities", () => {
  mount()
  expect(screen.getByRole("menuitem", { name: "device.panel.open" })).toBeInTheDocument()
  fireEvent.click(screen.getByRole("menuitem", { name: /^terminal\.open/ }))
  expect(mocks.capabilities).not.toHaveBeenCalled()
  expect(mocks.openPane).toHaveBeenCalledWith("terminal")
})

test("terminal toolbar restores a separated pane without hiding or closing terminals", async () => {
  mocks.list.mockResolvedValue([])
  mocks.snapshot.mockResolvedValue(null)
  const toggleExpanded = vi.fn()
  const hide = vi.fn()
  const pane = (expanded: boolean) => (
    <PanelControlsContext.Provider value={{ expanded, toggleExpanded }}>
      <TerminalWorkspacePane sessionId="chat-layout" cwd="/work" onClose={hide} />
    </PanelControlsContext.Provider>
  )
  const view = render(pane(true))
  fireEvent.click(await screen.findByRole("button", { name: "workspace.exitViewMode", pressed: true }))
  view.rerender(pane(false))
  fireEvent.click(screen.getByRole("button", { name: "workspace.enterViewMode", pressed: false }))
  expect(toggleExpanded).toHaveBeenCalledTimes(2)
  expect(hide).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "terminal.hide" }))
  expect(hide).toHaveBeenCalledOnce()
  expect(mocks.close).not.toHaveBeenCalled()
})

test("terminal uses workspace tabs with per-tab close and no permanent control or hint rows", async () => {
  let entries = [
    {
      terminalId: "one",
      title: "zsh",
      cwd: "/work",
      interactive: true,
      ownerWindow: "main",
      viewOwnerWindow: null
    },
    {
      terminalId: "two",
      title: "server",
      cwd: "/work",
      interactive: true,
      ownerWindow: "main",
      viewOwnerWindow: null
    }
  ]
  let active = "one"
  mocks.list.mockImplementation(() => Promise.resolve(entries))
  mocks.snapshot.mockImplementation(() => Promise.resolve(entries.find((entry) => entry.terminalId === active) ?? null))
  mocks.activate.mockImplementation((_session: string, id: string) => {
    active = id
    return Promise.resolve()
  })
  mocks.close.mockImplementation((entry: { terminalId: string }) => {
    entries = entries.filter((item) => item.terminalId !== entry.terminalId)
    return Promise.resolve()
  })
  const { container } = render(<TerminalWorkspacePane sessionId="chat-one" cwd="/work" onClose={vi.fn()} />)
  const tab = await screen.findByRole("tab", { name: "server" })
  expect(await screen.findByTestId("terminal-view")).toHaveAttribute("data-focus", "false")
  expect(tab.closest(".alwith-workspace-tabbar")).not.toBeNull()
  expect(screen.queryByRole("button", { name: "terminal.restart" })).not.toBeInTheDocument()
  expect(screen.queryByRole("button", { name: "terminal.stop" })).not.toBeInTheDocument()
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
  expect(screen.queryByText("/work")).not.toBeInTheDocument()
  fireEvent.click(tab)
  await waitFor(() => expect(mocks.activate).toHaveBeenCalledWith("chat-one", "two"))
  expect(await screen.findByRole("tabpanel")).toHaveAttribute("id", "terminal-panel-two")
  expect(screen.getByTestId("terminal-view")).toHaveAttribute("data-focus", "true")
  fireEvent.click(screen.getByRole("button", { name: "terminal.close server" }))
  await waitFor(() => expect(screen.queryByRole("tab", { name: "server" })).not.toBeInTheDocument())
  expect(mocks.close).toHaveBeenCalledWith(expect.objectContaining({ terminalId: "two" }))
  expect(screen.getByRole("tab", { name: "zsh" })).toHaveAttribute("aria-selected", "true")
  fireEvent.keyDown(container.querySelector("[data-terminal-workspace]")!, {
    key: "f",
    metaKey: true
  })
  expect(screen.getByRole("textbox", { name: "terminal.search" })).toHaveFocus()
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" })
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
})

test("an event queued before close cannot restore a deleted terminal tab", async () => {
  const entry = {
    terminalId: "closing",
    title: "zsh",
    cwd: "/work",
    interactive: true,
    ownerWindow: "main",
    viewOwnerWindow: null
  }
  let entries = [entry]
  mocks.list.mockImplementation(() => Promise.resolve(entries))
  mocks.snapshot.mockImplementation(() => Promise.resolve(entries[0] ?? null))
  mocks.close.mockImplementation(() => {
    entries = []
    return Promise.resolve()
  })
  vi.useFakeTimers()
  const { unmount } = render(<TerminalWorkspacePane sessionId="chat-close" cwd="/work" onClose={vi.fn()} />)
  await act(() => Promise.resolve())
  expect(screen.getByRole("tab", { name: "zsh" })).toBeInTheDocument()
  let finish!: (entries: (typeof entry)[]) => void
  const pending = new Promise<(typeof entry)[]>((resolve) => {
    finish = resolve
  })
  mocks.list.mockImplementationOnce(() => pending)
  try {
    const delivery = notify()
    await act(() => {
      fireEvent.click(screen.getByRole("button", { name: "terminal.close zsh" }))
      return Promise.resolve()
    })
    expect(screen.queryByRole("tab", { name: "zsh" })).not.toBeInTheDocument()
    await act(async () => {
      finish([entry])
      await delivery
    })
    expect(screen.queryByRole("tab", { name: "zsh" })).not.toBeInTheDocument()
    expect(screen.queryByTestId("terminal-view")).not.toBeInTheDocument()
    expect(mocks.close).toHaveBeenCalledOnce()
  } finally {
    unmount()
    vi.useRealTimers()
  }
})

test("headless startup keeps the selected view while allowing manual selection", async () => {
  const view = {
    terminalId: "view",
    title: "shell",
    cwd: "/work",
    interactive: true
  }
  const headless = {
    terminalId: "headless",
    title: "background",
    cwd: "/work",
    interactive: false
  }
  let entries = [view]
  let nativeActive = view
  mocks.list.mockImplementation(() => Promise.resolve(entries))
  mocks.snapshot.mockImplementation(() => Promise.resolve(nativeActive))
  mocks.activate.mockImplementation((_session: string, id: string) => {
    nativeActive = entries.find((entry) => entry.terminalId === id)!
    return Promise.resolve()
  })
  vi.useFakeTimers()
  const { unmount } = render(<TerminalWorkspacePane sessionId="chat-background" cwd="/work" onClose={vi.fn()} />)
  try {
    await act(async () => {})
    expect(screen.getByRole("tab", { name: "shell" })).toHaveAttribute("aria-selected", "true")
    entries = [view, headless]
    nativeActive = headless
    await act(async () => {
      await notify()
    })
    expect(screen.getByRole("tab", { name: "shell" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tab", { name: "background" })).toHaveAttribute("aria-selected", "false")
    expect(screen.getByTestId("terminal-view")).toHaveTextContent("view")
    fireEvent.click(screen.getByRole("tab", { name: "background" }))
    await act(async () => {
      await notify()
    })
    expect(screen.getByTestId("terminal-view")).toHaveTextContent("headless")
    const created = { ...view, terminalId: "created", title: "new shell" }
    mocks.register.mockImplementation(() => {
      entries = [...entries, created]
      nativeActive = created
      return Promise.resolve(created)
    })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "terminal.new" }))
      await notify()
    })
    expect(screen.getByRole("tab", { name: "new shell" })).toHaveAttribute("aria-selected", "true")
  } finally {
    unmount()
    vi.useRealTimers()
  }
})

test("reopening the pane restores the saved view instead of the background active terminal", async () => {
  const view = {
    terminalId: "view",
    title: "shell",
    cwd: "/work",
    interactive: true
  }
  const headless = {
    terminalId: "headless",
    title: "background",
    cwd: "/work",
    interactive: false
  }
  mocks.list.mockResolvedValue([view, headless])
  mocks.snapshot.mockResolvedValue(headless)
  mocks.restore.mockResolvedValue("view")
  render(<TerminalWorkspacePane sessionId="chat-restored" cwd="/work" onClose={vi.fn()} />)
  await waitFor(() => expect(screen.getByRole("tab", { name: "shell" })).toHaveAttribute("aria-selected", "true"))
  expect(screen.getByTestId("terminal-view")).toHaveTextContent("view")
})
