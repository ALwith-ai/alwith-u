import type { Session, ToolItem } from "@alwith/module-chat/client"
import { createSession, isDiffEntry } from "@alwith/module-chat/client"
import { SessionTimeline } from "@alwith/module-chat/session-timeline"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { ThemeProvider } from "@/components/theme-provider"
import { client } from "@/lib/client"
import { initI18n } from "@/lib/i18n"

import { useChatHost, useTimelineSlots } from "../chat-host"
import { navigationSoundStore } from "../codex/navigation-sound-store"
import { ChatDirectoryContext } from "../file-actions"
import { filePatches, updateUndone } from "../undo"
import { UndoActions } from "../undo-actions"

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn()
}))
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
  emit: vi.fn(),
  emitTo: vi.fn(),
  once: vi.fn()
}))
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    const { patches, reverse } = args as { patches: unknown[]; reverse: boolean | null }
    return { undone: patches.map(() => reverse === true), interrupted: false, result: null }
  })
})
navigationSoundStore.setState({ soundMode: "none" })
await initI18n("en")
const original = client.state
let sequence = 0
function item(id: string, path = "/project/a"): ToolItem {
  return {
    kind: "tool",
    id,
    at: 1,
    endedAt: 2,
    replayed: false,
    _meta: null,
    name: "apply_patch",
    title: "Edit",
    toolKind: "edit",
    status: "completed",
    locations: [],
    rawInput: null,
    rawOutput: null,
    content: [
      {
        type: "diff",
        changes: [{ operation: "modify", path }],
        patch: {
          format: "git_patch",
          text: "--- a\n+++ a\n@@ -1 +1 @@\n-old\n+new\n"
        }
      }
    ]
  }
}
function mount(items: ToolItem[]) {
  const id = `undo-test-${++sequence}`
  client.store.setState({
    sessions: {
      ...client.state.sessions,
      [id]: { ...createSession(id, "/project"), attached: true }
    }
  })
  return { id, view: render(<UndoActions sessionId={id} items={items} />) }
}
afterEach(() => {
  cleanup()
  client.store.setState(original, true)
  vi.restoreAllMocks()
})

test("collects repeated edits in order and refuses incomplete or failed change data", () => {
  const items = [item("a"), item("b")]
  expect(filePatches(items)).toHaveLength(2)
  expect(() => filePatches([{ ...items[0], status: "failed" }])).toThrow()
  const missing = item("missing")
  const entry = missing.content[0]
  if (isDiffEntry(entry)) delete entry.patch
  expect(() => filePatches([missing])).toThrow()
  expect(() => filePatches([])).toThrow()
  expect(updateUndone([], [1, 4], { applied: [1], failed: { index: 0, message: "conflict" } }, true)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    true
  ])
})

test("loads durable state before enabling undo, then re-reads it after remount", async () => {
  let undone = false
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    const { reverse } = args as { reverse: boolean | null }
    if (reverse !== null) undone = reverse
    return { undone: [undone], interrupted: false, result: null }
  })
  const items = [item("single")]
  const { id, view } = mount(items)
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled()
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByRole("button", { name: "Reapply" })
  view.unmount()
  render(<UndoActions sessionId={id} items={items} />)
  await waitFor(() => expect(screen.getByRole("button", { name: "Reapply" })).toBeEnabled())
  fireEvent.click(screen.getByRole("button", { name: "Reapply" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  expect(invoke).toHaveBeenCalledWith(
    "plugin:alwith-fs|workspace_patch_operation",
    expect.objectContaining({ root: "/project", operationId: JSON.stringify([id, ["single"]]), reverse: true })
  )
})

test("a partial native receipt offers both actions and retains full identity on retry", async () => {
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    const { reverse } = args as { reverse: boolean | null }
    return reverse === null
      ? { undone: [false, false], interrupted: false, result: null }
      : {
          undone: [false, true],
          interrupted: false,
          result: { applied: [1], failed: { index: 0, message: "patch does not apply" } }
        }
  })
  mount([item("first"), item("second", "/project/b")])
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Applied 1 batches"))
  expect(screen.getByRole("button", { name: "Reapply" })).toBeEnabled()
  expect((vi.mocked(invoke).mock.calls.at(-1)?.[1] as { patches: unknown[] }).patches).toHaveLength(2)
})

test("interrupted receipts disable writes and explain the uncertain outcome", async () => {
  vi.mocked(invoke).mockResolvedValue({ undone: [false], interrupted: true, result: null })
  mount([item("interrupted")])
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("lack complete reversible text patches"))
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled()
})

test("running and read-only sessions cannot mutate files", async () => {
  const { id } = mount([item("blocked")])
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  for (const change of [{ state: "running" as const }, { state: "idle" as const, readOnly: true }]) {
    act(() =>
      client.store.setState({
        sessions: { ...client.state.sessions, [id]: { ...client.state.sessions[id], ...change } }
      })
    )
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled()
  }
})

test("an unresolved mutation blocks repeated clicks", async () => {
  let finish!: (value: unknown) => void
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    const { reverse } = args as { reverse: boolean | null }
    if (reverse !== null)
      return new Promise((resolve) => {
        finish = resolve
      })
    return { undone: [false], interrupted: false, result: null }
  })
  mount([item("pending")])
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  fireEvent.click(screen.getByRole("button", { name: "Working…" }))
  expect(invoke).toHaveBeenCalledTimes(2)
  await act(async () => finish({ undone: [true], interrupted: false, result: null }))
})

test("the completed turn's real edited-files card mounts Undo through the shared timeline", async () => {
  const id = `undo-stream-${++sequence}`
  const session: Session = {
    ...createSession(id, "/project"),
    attached: true,
    items: [
      {
        kind: "user" as const,
        id: "user",
        at: 1,
        replayed: false,
        echo: null,
        _meta: null,
        content: [{ type: "text" as const, text: "Edit the file" }]
      },
      item("stream-edit"),
      {
        kind: "assistant" as const,
        echo: null,
        id: "answer",
        at: 3,
        replayed: false,
        _meta: null,
        content: [{ type: "text" as const, text: "Done" }]
      }
    ]
  }
  client.store.setState({ sessions: { ...client.state.sessions, [id]: session } })
  function Stream() {
    const host = useChatHost(session.id)
    const slots = useTimelineSlots()
    return <SessionTimeline {...slots} host={host} client={client} session={session} />
  }
  render(
    <ThemeProvider>
      <ChatDirectoryContext value={session.cwd}>
        <Stream />
      </ChatDirectoryContext>
    </ThemeProvider>
  )
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
})

test("another window's completed operation refreshes the receipt without a local mutation", async () => {
  let undone = false
  vi.mocked(invoke).mockImplementation(async () => ({ undone: [undone], interrupted: false, result: null }))
  mount([item("other-window")])
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  undone = true
  await act(async () => {
    for (const [event, listener] of vi.mocked(listen).mock.calls) {
      if (event === "workspace:change")
        listener({
          event,
          id: 1,
          payload: { root: "/project", paths: ["/project/a"], subscriptionIds: null, error: null }
        })
    }
  })
  await waitFor(() => expect(screen.getByRole("button", { name: "Reapply" })).toBeEnabled())
  expect(vi.mocked(invoke).mock.calls.every(([, args]) => (args as { reverse: boolean | null }).reverse === null)).toBe(
    true
  )
})

test("a lost mutation reply reconciles the durable state before allowing another action", async () => {
  let undone = false
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    if ((args as { reverse: boolean | null }).reverse === true) {
      undone = true
      throw new Error("Reply lost")
    }
    return { undone: [undone], interrupted: false, result: null }
  })
  mount([item("lost-reply")])
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  fireEvent.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(() => expect(screen.getByRole("button", { name: "Reapply" })).toBeEnabled())
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  expect(screen.getByRole("status")).toHaveTextContent("Reply lost")
})

test("a failed receipt read is disabled until a successful retry, which clears its error", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("Read unavailable"))
  mount([item("read-retry")])
  await screen.findByRole("status")
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled()
  fireEvent(window, new Event("focus"))
  await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled())
  expect(screen.queryByRole("status")).toBeNull()
})

test("a remounted card restores the native failure message instead of silently hiding it", async () => {
  vi.mocked(invoke).mockResolvedValue({
    undone: [false],
    interrupted: false,
    result: { applied: [], failed: { index: 0, message: "patch does not apply" }, warning: null }
  })
  const items = [item("persisted-failure")]
  const { id, view } = mount(items)
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("patch does not apply"))
  view.unmount()
  render(<UndoActions sessionId={id} items={items} />)
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("patch does not apply"))
})

test("equivalent timeline rerenders keep the receipt and error visible without another native read", async () => {
  vi.mocked(invoke).mockResolvedValue({
    undone: [false],
    interrupted: false,
    result: { applied: [], failed: { index: 0, message: "patch does not apply" }, warning: null }
  })
  const items = [item("stable-timeline")]
  const { id, view } = mount(items)
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("patch does not apply"))
  const reads = vi.mocked(invoke).mock.calls.length
  for (let index = 0; index < 5; index++) {
    view.rerender(
      <UndoActions sessionId={id} items={items.map((value) => ({ ...value, content: [...value.content] }))} />
    )
    expect(screen.getByRole("status")).toHaveTextContent("patch does not apply")
  }
  await act(async () => {})
  expect(invoke).toHaveBeenCalledTimes(reads)
})
