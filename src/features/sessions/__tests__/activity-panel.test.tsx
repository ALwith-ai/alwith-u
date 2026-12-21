import { afterEach, expect, test, vi } from "bun:test"

import { type SessionRunState } from "@alwith/api"
import { createSession, type MessageItem } from "@alwith/module-chat/client"
import type { SessionSummary } from "@alwith/module-chat/client"
import { sessionNavigationStore } from "@alwith/module-chat/session-list"
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { useChatWindowSurface } from "@/lib/chat-window-state"
import { client } from "@/lib/client"
import { initI18n } from "@/lib/i18n"

import { ActivityPanel } from "../activity-panel"
import { sessionListClient } from "../session-list-client"
import { SessionListHostProvider } from "../session-list-host"
import { useSessionsUiStore } from "../store"

const terminalMetadata = vi.hoisted((): { ports: Record<string, number[]> } => ({ ports: {} }))
await vi.mock("@/features/terminal/ports", async (original) => ({
  ...(await original<object>()),
  useTerminalPorts: () => terminalMetadata.ports
}))
await initI18n("en")
await vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}), openPath: vi.fn(async () => {}) }))
await vi.mock("@/lib/chat-window", () => ({ focusChatSession: vi.fn(async () => {}) }))
const { focusChatSession } = await import("@/lib/chat-window")
const { openUrl } = await import("@tauri-apps/plugin-opener")
const originalState = client.state
const originalUi = useSessionsUiStore.getState()
afterEach(async () => {
  await act(() => {
    return Promise.try(() => {
      cleanup()
      terminalMetadata.ports = {}
      client.store.setState(originalState, true)
      useSessionsUiStore.setState(originalUi, true)
      sessionNavigationStore(sessionListClient).set({ activityCollapsedGroups: new Set() })
      useChatWindowSurface.setState({ sessionId: null, visible: false })
      vi.clearAllMocks()
      vi.restoreAllMocks()
    })
  })
})

function record(sessionId: string, reusableDraft: boolean, state: SessionRunState["state"] = "idle"): SessionRunState {
  return {
    sessionId,
    reusableDraft,
    state,
    cwd: "/tmp",
    title: sessionId,
    owner: "stdio",
    since: 0,
    lastActivityAt: 0,
    version: 1,
    interruption: null,
    tasks: [],
    listeningPorts: [],
    executionId: null,
    executionRole: null
  }
}

test("startup snapshots stay out of the actual activity panel until a new activity event", async () => {
  const historical = [record("historical-idle", false), record("historical-done", false, "done")]
  client.applyRunStates(historical, "snapshot")
  const view = render(<ActivityPanel selectedId={null} onSelect={() => {}} />, { wrapper: SessionListHostProvider })
  expect(rowIds(view.container)).toEqual([])
  await act(() => Promise.try(() => client.applyRunStates([...historical, record("new-turn", false, "running")])))
  expect(rowIds(view.container)).toEqual(["new-turn"])
  await act(() => Promise.try(() => client.applyRunStates([...historical, record("new-turn", false, "done")])))
  expect(rowIds(view.container)).toEqual(["new-turn"])
  expect(client.state.runStates["historical-done"]?.state).toBe("done")
})

test("startup event records without a live owner stay out of activity", () => {
  client.applyRunStates([{ ...record("detached-history", false), owner: "" }])
  const view = render(<ActivityPanel selectedId={null} onSelect={() => {}} />, { wrapper: SessionListHostProvider })
  expect(rowIds(view.container)).toEqual([])
})

test.each([true, false])(
  "restored idle history joins activity after attachment succeeds (snapshot first=%s)",
  async (snapshotFirst) => {
    const restored = { ...createSession("restored", "/tmp"), attached: true, restoring: true }
    const records = [record("restored", false), record("untouched", false)]
    if (snapshotFirst) client.applyRunStates(records, "snapshot")
    client.store.setState({ sessions: { restored } })
    const view = render(<ActivityPanel selectedId="restored" onSelect={() => {}} />, {
      wrapper: SessionListHostProvider
    })
    if (!snapshotFirst) await act(() => Promise.try(() => client.applyRunStates(records, "snapshot")))
    expect(rowIds(view.container)).toEqual([])
    await act(() =>
      Promise.try(() => client.store.setState({ sessions: { restored: { ...restored, restoring: false } } }))
    )
    expect(rowIds(view.container)).toEqual(["restored"])
    await act(() => Promise.try(() => client.applyRunStates([record("untouched", false)])))
    expect(rowIds(view.container)).toEqual([])
  }
)

test("title search filters activity while keeping the owned draft available", () => {
  client.store.setState({ sessionList: [], drafts: { draft: true }, draftSessions: { draft: "main" } })
  client.applyRunStates([record("Quarterly Report", false), record("Other work", false), record("draft", true)])
  const view = render(<ActivityPanel selectedId={null} onSelect={() => {}} query="  REPORT  " />, {
    wrapper: SessionListHostProvider
  })
  expect(view.getByText("Quarterly Report")).toBeInTheDocument()
  expect(view.getByText("draft")).toBeInTheDocument()
  expect(view.queryByText("Other work")).not.toBeInTheDocument()
  view.rerender(<ActivityPanel selectedId={null} onSelect={() => {}} query="" />)
  expect(view.getByText("Other work")).toBeInTheDocument()
})

test("owned unsent drafts appear as activity navigation targets", async () => {
  client.store.setState({ sessionList: [], drafts: { deleted: true }, draftSessions: { deleted: "main" } })
  client.applyRunStates([
    record("deleted", true),
    record("reconnected", true),
    record("conversation", false, "running")
  ])
  const selected: string[] = []
  const view = render(
    <ActivityPanel selectedId={null} onSelect={(sessionRow) => selected.push(sessionRow.sessionId)} />,
    { wrapper: SessionListHostProvider }
  )
  expect(view.getByText("deleted")).toBeInTheDocument()
  // Deletion drops local ownership; Runtime may still broadcast the unsent draft.
  await act(() => Promise.try(() => client.store.setState({ drafts: {}, draftSessions: {} })))
  await act(() =>
    Promise.try(() =>
      client.applyRunStates([
        record("deleted", true),
        record("reconnected", true),
        record("conversation", false, "running")
      ])
    )
  )
  expect(view.queryByText("deleted")).not.toBeInTheDocument()
  expect(view.queryByText("reconnected")).not.toBeInTheDocument()
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "1", ctrlKey: true })))
  expect(selected).toEqual(["conversation"])
  await act(() => Promise.try(() => fireEvent.click(view.getByText("conversation"))))
  expect(selected).toEqual(["conversation", "conversation"])
})

test("first send appears only after local ownership and Runtime draft state have both transitioned", async () => {
  client.store.setState({ sessionList: [], drafts: { draft: true }, draftSessions: { draft: "main" } })
  client.applyRunStates([record("draft", true)])
  const view = render(<ActivityPanel selectedId="draft" onSelect={() => {}} />, { wrapper: SessionListHostProvider })
  await act(() => Promise.try(() => client.store.setState({ drafts: {}, draftSessions: {} })))
  expect(view.queryByText("draft")).not.toBeInTheDocument()
  await act(() => Promise.try(() => client.applyRunStates([record("draft", false, "running")])))
  expect(view.getByText("draft")).toBeInTheDocument()
  await act(() => Promise.try(() => client.applyRunStates([record("draft", false, "done")])))
  expect(view.getByText("draft")).toBeInTheDocument()
  expect(client.state.runStates.draft?.state).toBe("done")
})

test("conversations remain navigable in every Runtime state without a sidebar history entry", async () => {
  client.store.setState({ sessionList: [], draftSessions: {} })
  client.applyRunStates([
    record("running", false, "running"),
    record("approval", false, "requires_action"),
    record("done", false, "done"),
    record("idle", false)
  ])
  const selected: SessionSummary[] = []
  const view = render(<ActivityPanel selectedId={null} onSelect={(sessionRow) => selected.push(sessionRow)} />, {
    wrapper: SessionListHostProvider
  })
  for (const id of ["running", "approval", "done", "idle"])
    await act(() => Promise.try(() => fireEvent.click(view.getByText(id))))
  expect(selected.map((sessionRow) => sessionRow.sessionId)).toEqual(["running", "approval", "done", "idle"])
  expect(selected.every((sessionRow) => sessionRow.cwd === "/tmp")).toBe(true)
})

function rowIds(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll("[data-session-id]")].map((row) => row.getAttribute("data-session-id"))
}

test("activity order survives updated timestamps, reversed snapshots and panel remounts", async () => {
  client.applyRunStates([record("first", false), record("second", false)])
  const view = render(<ActivityPanel selectedId={null} onSelect={() => {}} />, { wrapper: SessionListHostProvider })
  expect(rowIds(view.container)).toEqual(["first", "second"])
  await act(() => {
    return Promise.try(() => {
      client.store.setState({
        sessionList: [
          { sessionId: "first", title: "first", cwd: "/tmp", updatedAt: "2026-10-12T12:00:00Z", archived: false },
          { sessionId: "second", title: "second", cwd: "/tmp", updatedAt: "2026-10-12T10:00:00Z", archived: false }
        ]
      })
      client.applyRunStates([record("second", false), record("first", false, "running")])
    })
  })
  expect(rowIds(view.container)).toEqual(["first", "second"])
  view.unmount()
  client.applyRunStates([record("third", false), record("second", false), record("first", false)])
  const remounted = render(<ActivityPanel selectedId={null} onSelect={() => {}} />, {
    wrapper: SessionListHostProvider
  })
  expect(rowIds(remounted.container)).toEqual(["first", "second", "third"])
  await act(() => Promise.try(() => client.applyRunStates([record("second", false), record("third", false)])))
  await act(() =>
    Promise.try(() => client.applyRunStates([record("first", false), record("third", false), record("second", false)]))
  )
  expect(rowIds(remounted.container)).toEqual(["second", "third", "first"])
})

test("Ctrl hints and shortcuts follow visible rows and ignore collapsed groups", async () => {
  client.applyRunStates([record("background", false), record("foreground", false)])
  const selected: string[] = []
  const view = render(
    <ActivityPanel selectedId="foreground" onSelect={(sessionRow) => selected.push(sessionRow.sessionId)} />,
    { wrapper: SessionListHostProvider }
  )
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "Control", ctrlKey: true })))
  expect(view.getByText("Ctrl+1")).toBeInTheDocument()
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "2", ctrlKey: true })))
  expect(selected).toEqual(["background"])
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Background" }))))
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "2", ctrlKey: true })))
  expect(selected).toEqual(["background"])
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "1", ctrlKey: true })))
  expect(selected).toEqual(["background", "foreground"])
  await act(() => Promise.try(() => fireEvent.blur(window)))
  expect(view.queryByText("Ctrl+1")).not.toBeInTheDocument()
})

test("shared ports follow Runtime's session assignment and open without selecting a session", async () => {
  client.applyRunStates([{ ...record("first", false), listeningPorts: [50945] }, record("second", false)])
  const select = vi.fn()
  const view = render(<ActivityPanel selectedId={null} onSelect={select} />, { wrapper: SessionListHostProvider })
  const port = view.getByRole("button", { name: ":50945" })
  expect(port.closest("[data-session-id]")).toHaveAttribute("data-session-id", "first")
  await act(() => Promise.try(() => fireEvent.click(port)))
  expect(openUrl).toHaveBeenCalledExactlyOnceWith("http://localhost:50945")
  expect(select).not.toHaveBeenCalled()
  await act(() =>
    Promise.try(() =>
      client.applyRunStates([record("first", false), { ...record("second", false), listeningPorts: [50945] }])
    )
  )
  expect(view.getAllByRole("button", { name: ":50945" })).toHaveLength(1)
  expect(view.getByRole("button", { name: ":50945" }).closest("[data-session-id]")).toHaveAttribute(
    "data-session-id",
    "second"
  )
})

test("unopened activities fetch replies without selecting or reading either session", async () => {
  client.store.setState({ connection: "ready", sessions: {} })
  client.applyRunStates([record("first", false, "done"), record("second", false)])
  const replies = vi.spyOn(client, "activityReply").mockImplementation((id) => Promise.resolve(`Reply for ${id}`))
  const select = vi.fn()
  const view = render(<ActivityPanel selectedId={null} onSelect={select} />, { wrapper: SessionListHostProvider })
  await waitFor(() => expect(view.getByText("Reply for first")).toBeInTheDocument())
  expect(view.getByText("Reply for second")).toBeInTheDocument()
  expect(replies).toHaveBeenCalledWith("first")
  expect(replies).toHaveBeenCalledWith("second")
  expect(select).not.toHaveBeenCalled()
  expect(client.state.sessions).toEqual({})
  expect(client.state.runStates.first?.state).toBe("done")
  const row = view.getByText("Reply for first").closest("[data-session-id]")
  expect(row).toHaveClass("items-center")
  expect(row).not.toHaveClass("items-start")
})

test("visible chat-window sessions join the foreground and clicks focus their existing window", async () => {
  client.applyRunStates([record("background", false), record("chat-window", false), record("main", false)])
  client.store.setState({ sessionWindows: { "chat-window": "chat" } })
  useChatWindowSurface.setState({ sessionId: "chat-window", visible: true })
  const selected: string[] = []
  const view = render(
    <ActivityPanel selectedId="main" onSelect={(sessionRow) => selected.push(sessionRow.sessionId)} />,
    { wrapper: SessionListHostProvider }
  )
  expect(rowIds(view.container)).toEqual(["chat-window", "main", "background"])
  expect(view.getByLabelText("Floating window")).toBeInTheDocument()
  await act(() => Promise.try(() => fireEvent.click(view.getByText("chat-window"))))
  expect(focusChatSession).toHaveBeenCalledExactlyOnceWith("chat-window")
  expect(selected).toEqual([])
  await act(() => Promise.try(() => useChatWindowSurface.setState({ visible: false })))
  expect(rowIds(view.container)).toEqual(["main", "background", "chat-window"])
  // Hidden windows still own their conversation; opening reveals them instead of migrating it.
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "3", ctrlKey: true })))
  expect(focusChatSession).toHaveBeenCalledTimes(2)
  expect(selected).toEqual([])
})

test.each([true, false])("primary-modifier navigation respects platform and active dialogs (mac=%s)", async (mac) => {
  // The list reads the platform itself, as U does.
  vi.spyOn(navigator, "platform", "get").mockReturnValue(mac ? "MacIntel" : "Win32")
  client.applyRunStates([record("target", false)])
  const selected: string[] = []
  const view = render(
    <ActivityPanel selectedId={null} onSelect={(sessionRow) => selected.push(sessionRow.sessionId)} />,
    { wrapper: SessionListHostProvider }
  )
  const modifier = mac ? { metaKey: true } : { ctrlKey: true }
  await act(() =>
    Promise.try(() => fireEvent.keyDown(window, { key: "1", ...(mac ? { ctrlKey: true } : { metaKey: true }) }))
  )
  expect(selected).toEqual([])
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: mac ? "Meta" : "Control", ...modifier })))
  expect(view.getByText(mac ? "⌘1" : "Ctrl+1")).toBeInTheDocument()
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "1", ...modifier })))
  expect(selected).toEqual(["target"])
  const dialog = render(<div role="dialog" aria-label="Test dialog" />)
  await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "1", ...modifier })))
  expect(selected).toEqual(["target"])
  dialog.unmount()
  await act(() => Promise.try(() => fireEvent.keyUp(window, { key: mac ? "Meta" : "Control" })))
  expect(view.queryByText(mac ? "⌘1" : "Ctrl+1")).not.toBeInTheDocument()
})

test("background conversations retain their floating host across selection changes", async () => {
  client.applyRunStates([record("first", false), record("second", false)])
  client.store.setState({ sessionWindows: { first: "chat", second: "chat" } })
  useChatWindowSurface.setState({ sessionId: "second", visible: true })
  const selected = vi.fn()
  const view = render(<ActivityPanel selectedId={null} onSelect={selected} />, { wrapper: SessionListHostProvider })
  expect(rowIds(view.container)).toEqual(["second", "first"])
  expect(view.getAllByLabelText("Floating window")).toHaveLength(2)
  await act(() => Promise.try(() => fireEvent.click(view.getByText("first"))))
  expect(focusChatSession).toHaveBeenCalledExactlyOnceWith("first")
  expect(selected).not.toHaveBeenCalled()
  await act(() => Promise.try(() => client.store.setState({ sessionWindows: { first: "main", second: "chat" } })))
  expect(view.getAllByLabelText("Floating window")).toHaveLength(1)
  await act(() => Promise.try(() => fireEvent.click(view.getByText("first"))))
  expect(selected).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "first" }))
})

test("the state dot carries Runtime's interruption as its title", () => {
  return Promise.try(() => {
    client.store.setState({ sessionList: [], draftSessions: {} })
    client.applyRunStates([record("paused", false, "running")])
    client.applyRunStates([{ ...record("paused", false, "requires_action"), interruption: "runtime restarted" }])
    const view = render(<ActivityPanel selectedId={null} onSelect={() => {}} />, { wrapper: SessionListHostProvider })
    expect(view.getByTitle("runtime restarted")).toBeInTheDocument()
  })
})

test("reply previews follow their own session's latest assistant upsert and preserve running tasks", async () => {
  const message = (id: string, kind: MessageItem["kind"], text: string): MessageItem => ({
    id,
    kind,
    content: [{ type: "text", text }],
    at: 0,
    replayed: false,
    _meta: null,
    echo: null
  })
  const first = {
    ...createSession("first", "/tmp"),
    items: [message("reply", "assistant", "First response"), message("user", "user", "New request")]
  }
  client.store.setState({
    sessions: {
      first,
      second: {
        ...createSession("second", "/tmp"),
        items: [message("reply", "assistant", "Second response"), message("thought", "thought", "Private reasoning")]
      }
    }
  })
  client.applyRunStates([
    {
      ...record("first", false, "running"),
      tasks: [{ id: "worker", title: "Checking results", background: true, since: 0 }]
    },
    record("second", false)
  ])
  const view = render(<ActivityPanel selectedId="first" onSelect={() => {}} />, { wrapper: SessionListHostProvider })
  expect(view.getByText("First response").closest("[data-session-id]")).toHaveAttribute("data-session-id", "first")
  expect(view.getByText("Second response").closest("[data-session-id]")).toHaveAttribute("data-session-id", "second")
  expect(view.queryByText("Private reasoning")).not.toBeInTheDocument()
  expect(view.queryByText("New request")).not.toBeInTheDocument()
  expect(view.getByText("Checking results")).toBeInTheDocument()
  await act(() =>
    Promise.try(() =>
      client.store.setState({
        sessions: {
          ...client.state.sessions,
          first: { ...first, items: [message("reply", "assistant", "Updated\nstreaming response")] }
        }
      })
    )
  )
  expect(view.queryByText("First response")).not.toBeInTheDocument()
  expect(view.getByText("Updated streaming response")).toHaveClass("line-clamp-2")
  expect(view.getByText("Second response")).toBeInTheDocument()
})

test("an unread completion renders a blue dot until Runtime confirms it was read", async () => {
  client.applyRunStates([record("unread", false, "done")])
  const view = render(<ActivityPanel selectedId={null} onSelect={() => {}} />, { wrapper: SessionListHostProvider })
  const row = () => view.container.querySelector('[data-session-id="unread"]')!
  expect(row().querySelector(".bg-blue-500")).not.toBeNull()
  expect(row().querySelector(".bg-green-500")).toBeNull()
  await act(() => Promise.try(() => client.applyRunStates([record("unread", false, "idle")])))
  expect(row().querySelector(".bg-blue-500")).toBeNull()
  expect(row().querySelector(".bg-green-500")).not.toBeNull()
})

test("application terminal ports merge beneath their owning activity and disappear after stop", async () => {
  const runtime = [{ ...record("headless", false), listeningPorts: [44001] }, record("visible", false)]
  client.applyRunStates(runtime)
  terminalMetadata.ports = { headless: [44001, 44002], visible: [44003] }
  const select = vi.fn()
  const view = render(<ActivityPanel selectedId={null} onSelect={select} />, { wrapper: SessionListHostProvider })
  expect(view.getAllByRole("button", { name: ":44001" })).toHaveLength(1)
  for (const [port, owner] of [
    [44002, "headless"],
    [44003, "visible"]
  ] as const) {
    expect(view.getByRole("button", { name: `:${port}` }).closest("[data-session-id]")).toHaveAttribute(
      "data-session-id",
      owner
    )
  }
  await act(() => Promise.resolve(fireEvent.click(view.getByRole("button", { name: ":44003" }))))
  expect(openUrl).toHaveBeenCalledExactlyOnceWith("http://localhost:44003")
  expect(select).not.toHaveBeenCalled()
  terminalMetadata.ports = { headless: [], visible: [44003] }
  view.rerender(<ActivityPanel selectedId={null} onSelect={select} />)
  expect(view.queryByRole("button", { name: ":44002" })).not.toBeInTheDocument()
  expect(view.getByRole("button", { name: ":44001" })).toBeInTheDocument()
  expect(client.state.runStates.headless).toEqual(runtime[0])
})

test("browser activity opens its browser surface without changing main selection", async () => {
  const { useBrowserQuickChat } = await import("@/features/browser/quick-chat-state")
  const original = useBrowserQuickChat.getState()
  try {
    useBrowserQuickChat.setState({ sessionId: "browser", cwd: "/tmp", visible: true })
    client.applyRunStates([record("browser", false, "running"), record("main", false)])
    const onSelect = vi.fn()
    const view = render(<ActivityPanel selectedId="main" onSelect={onSelect} />, { wrapper: SessionListHostProvider })
    const row = view.container.querySelector('[data-session-id="browser"]')!
    expect(row.querySelector('[aria-label="Browser conversation"]')).not.toBeNull()
    await act(() => Promise.try(() => fireEvent.click(row)))
    expect(onSelect).not.toHaveBeenCalled()
    expect(useBrowserQuickChat.getState().revealSessionId).toBe("browser")
    expect(useBrowserQuickChat.getState().sessionId).toBe("browser")
    await act(() => Promise.try(() => useBrowserQuickChat.setState({ visible: false })))
    view.rerender(<ActivityPanel selectedId="another" onSelect={onSelect} />)
    expect(
      view.container.querySelector('[data-session-id="browser"] [aria-label="Browser conversation"]')
    ).not.toBeNull()
  } finally {
    useBrowserQuickChat.setState(original, true)
  }
})
