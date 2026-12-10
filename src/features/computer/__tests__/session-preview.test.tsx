import type { ComputerPreview_Serialize } from "@alwith/module-computer/commands"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { useStore } from "zustand"
import { createStore } from "zustand/vanilla"

const native = vi.hoisted(() => ({
  subscribe: vi.fn<(request: { subscriptionId: string }) => Promise<unknown>>(),
  unsubscribe: vi.fn(),
  listen: vi.fn<(handler: (event: { payload: unknown }) => void) => Promise<() => void>>(),
  stopSession: vi.fn(),
  cancel: vi.fn(),
  stop: vi.fn(),
  focus: vi.fn(),
  unlisten: vi.fn()
}))
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }))
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "main" })
}))
vi.mock("@alwith/module-computer/commands", () => ({
  commands: {
    focus: native.focus,
    stopSession: native.stopSession,
    stop: native.stop,
    subscribe: native.subscribe,
    unsubscribe: native.unsubscribe
  },
  events: { "computer:preview": { listen: native.listen } }
}))
const runs = createStore<{ runStates: Record<string, { state: string }> }>(() => ({ runStates: {} }))
vi.mock("@/lib/client", () => ({
  client: { cancel: native.cancel },
  useApp: (selector: (state: ReturnType<typeof runs.getState>) => unknown) => useStore(runs, selector)
}))
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key })
}))
import {
  computerPreviewSessions,
  pendingComputerCalls,
  syncComputerPreviewRuns,
  trackComputerCall
} from "../pending-calls"
import { SessionPreview } from "../session-preview"

beforeEach(() => {
  vi.resetAllMocks()
  syncComputerPreviewRuns({})
  native.subscribe.mockResolvedValue(undefined)
  native.unsubscribe.mockResolvedValue(undefined)
  native.listen.mockResolvedValue(native.unlisten)
  native.stopSession.mockResolvedValue(undefined)
  pendingComputerCalls.setState(["a", "b"], true)
  computerPreviewSessions.setState(["a", "b"], true)
  runs.setState({
    runStates: { a: { state: "running" }, b: { state: "running" } }
  })
})
afterEach(cleanup)
async function emit(sessionId: string, phase: string, subscriptionId?: string, refreshing = false) {
  await waitFor(() => expect(native.subscribe).toHaveBeenCalled())
  const subscription = native.subscribe.mock.lastCall
  if (subscription === undefined) throw new Error("The preview never subscribed")
  const payload: ComputerPreview_Serialize = {
    subscriptionId: subscriptionId ?? subscription[0].subscriptionId,
    activity: {
      refreshing,
      sessionId,
      phase,
      queuePosition: phase === "queued" ? 1 : 0,
      ownerSessionId: "a",
      action: "click",
      target: { pid: 1, windowId: 2 },
      revision: 1
    },
    frame:
      phase === "active"
        ? {
            title: "Document",
            appName: "TextEdit",
            image: "data:image/jpeg;base64,AAAA",
            cursor: null
          }
        : null,
    error: null
  }
  void act(() => native.listen.mock.calls.at(-1)?.[0]({ payload }))
}
test("refreshing the current window keeps its frame and application-only title", async () => {
  render(<SessionPreview sessionId="a" />)
  await emit("a", "active")
  const image = screen.getByRole("img")
  await emit("a", "active", undefined, true)
  expect(screen.getByRole("img")).toBe(image)
  expect(screen.getByText("TextEdit")).toBeInTheDocument()
  expect(screen.queryByText(/computer.preview.refreshing/)).not.toBeInTheDocument()
  expect(screen.queryByText("computer.preview.waiting")).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "computer.preview.focus" })).toBeDisabled()
  await emit("a", "active")
  expect(screen.getByRole("button", { name: "computer.preview.focus" })).not.toBeDisabled()
})
test("only matching subscription and conversation may display live frames", async () => {
  const view = render(<SessionPreview sessionId="a" />)
  await emit("b", "active")
  expect(screen.queryByRole("img")).not.toBeInTheDocument()
  await emit("a", "active", "stale-subscription")
  expect(screen.queryByRole("img")).not.toBeInTheDocument()
  await emit("a", "active")
  expect(screen.getByText("TextEdit")).toBeInTheDocument()
  expect(screen.getByRole("img")).toBeInTheDocument()
  await emit("a", "idle")
  expect(screen.getByRole("img")).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "computer.preview.focus" })).toBeDisabled()
  const subscriptionId = native.subscribe.mock.calls[0]?.[0].subscriptionId
  view.unmount()
  expect(native.unlisten).toHaveBeenCalled()
  expect(native.unsubscribe).toHaveBeenCalledWith({ subscriptionId })
})
test("queued panel cancels its own session without stopping global authority", async () => {
  render(<SessionPreview sessionId="b" />)
  await emit("b", "queued")
  expect(screen.queryByRole("img")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "computer.preview.cancelQueue" }))
  await waitFor(() =>
    expect(native.stopSession).toHaveBeenCalledExactlyOnceWith({
      sessionId: "b"
    })
  )
  expect(native.cancel).not.toHaveBeenCalled()
  expect(native.stop).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole("region", { name: "computer.preview.title" })).not.toBeInTheDocument())
  expect(computerPreviewSessions.getState()).toEqual(["a"])
})

test("preview supports collapse, expansion and stopping from the enlarged view", async () => {
  render(<SessionPreview sessionId="a" />)
  await emit("a", "active")
  fireEvent.click(screen.getByRole("button", { name: "computer.preview.collapse" }))
  expect(screen.queryByRole("img")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "computer.preview.expand" }))
  expect(screen.getByRole("img")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "computer.preview.enlarge" }))
  expect(screen.getByRole("dialog")).toBeInTheDocument()
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "computer.preview.stop"
    })
  )
  await waitFor(() =>
    expect(native.stopSession).toHaveBeenCalledExactlyOnceWith({
      sessionId: "a"
    })
  )
  expect(native.cancel).not.toHaveBeenCalled()
  expect(native.stop).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
})

test("stopping between calls dismisses the preview until the next turn", async () => {
  pendingComputerCalls.setState([], true)
  render(<SessionPreview sessionId="a" />)
  await emit("a", "active")
  await emit("a", "idle")

  const stop = Promise.withResolvers<void>()
  native.stopSession.mockReturnValueOnce(stop.promise)
  const button = screen.getByRole("button", { name: "computer.preview.stop" })
  fireEvent.click(button)
  expect(button).toBeDisabled()
  await act(async () => stop.resolve())
  expect(button).not.toBeInTheDocument()
  expect(runs.getState().runStates.a?.state).toBe("running")

  await act(() => trackComputerCall("a", async () => {}))
  expect(screen.queryByRole("region", { name: "computer.preview.title" })).not.toBeInTheDocument()

  act(() => syncComputerPreviewRuns({}))
  await act(() => trackComputerCall("a", async () => {}))
  await waitFor(() => expect(native.subscribe).toHaveBeenCalledTimes(2))
  await emit("a", "active")
  expect(screen.getByRole("img")).toBeInTheDocument()
})

test("the preview survives tool gaps until Runtime finishes the turn", async () => {
  pendingComputerCalls.setState([], true)
  computerPreviewSessions.setState([], true)
  render(<SessionPreview sessionId="a" />)
  expect(native.subscribe).not.toHaveBeenCalled()

  const other = Promise.withResolvers<void>()
  const otherCall = trackComputerCall("b", () => other.promise)
  expect(native.subscribe).not.toHaveBeenCalled()

  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let calls: Promise<void>[]
  act(() => {
    calls = [trackComputerCall("a", () => first.promise), trackComputerCall("a", () => second.promise)]
  })
  await emit("a", "active")
  const subscriptionId = native.subscribe.mock.lastCall![0].subscriptionId
  expect(screen.getByRole("img")).toBeInTheDocument()
  await act(async () => {
    first.resolve()
    await calls[0]
  })
  expect(screen.getByRole("img")).toBeInTheDocument()
  await act(async () => {
    second.resolve()
    await calls[1]
  })
  expect(screen.getByRole("img")).toBeInTheDocument()
  expect(screen.getByText("TextEdit")).toBeInTheDocument()
  expect(screen.queryByText(/computer.preview.thinking/)).not.toBeInTheDocument()
  expect(native.unsubscribe).not.toHaveBeenCalled()
  act(() => runs.setState({ runStates: { a: { state: "requires_action" } } }))
  expect(screen.getByText("TextEdit")).toBeInTheDocument()
  expect(screen.queryByText(/computer.preview.waitingUser/)).not.toBeInTheDocument()
  await emit("a", "queued")
  expect(screen.getByRole("img")).toBeInTheDocument()
  act(() => runs.setState({ runStates: { a: { state: "running" } } }))
  expect(screen.getByText("TextEdit")).toBeInTheDocument()
  expect(screen.queryByText(/computer.preview.queued/)).not.toBeInTheDocument()
  expect(screen.queryByText("computer.preview.waiting")).not.toBeInTheDocument()
  act(() => syncComputerPreviewRuns({}))
  expect(screen.queryByRole("region", { name: "computer.preview.title" })).not.toBeInTheDocument()
  expect(native.unsubscribe).toHaveBeenCalledWith({ subscriptionId })
  other.resolve()
  await otherCall
})

test("clicking the preview focuses its own session and observed revision", async () => {
  render(<SessionPreview sessionId="a" />)
  await emit("a", "active")
  fireEvent.click(screen.getByRole("button", { name: "computer.preview.focus" }))
  await waitFor(() =>
    expect(native.focus).toHaveBeenCalledExactlyOnceWith({
      sessionId: "a",
      revision: 1
    })
  )
})

test("the preview header drags within its viewport and leaves toolbar buttons clickable", async () => {
  const view = render(
    <div>
      <div>
        <SessionPreview sessionId="a" />
      </div>
    </div>
  )
  await emit("a", "active")
  const card = screen.getByRole("region", { name: "computer.preview.title" })
  const header = screen.getByText("TextEdit").parentElement!
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(704, 8, 288, 180))
  vi.spyOn(card.parentElement!.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 700))
  header.setPointerCapture = vi.fn()
  const pointer = (type: string, x: number, y: number) => {
    const event = new Event(type, { bubbles: true })
    Object.assign(event, { pointerId: 1, button: 0, clientX: x, clientY: y })
    fireEvent(header, event)
  }
  pointer("pointerdown", 750, 20)
  pointer("pointermove", 650, 120)
  expect(card).toHaveStyle({ transform: "translate(-100px, 100px)" })
  pointer("pointermove", 2000, -100)
  expect(card).toHaveStyle({ transform: "translate(0px, 0px)" })
  pointer("pointerup", 2000, -100)
  fireEvent.click(screen.getByRole("button", { name: "computer.preview.collapse" }))
  expect(screen.queryByRole("img")).not.toBeInTheDocument()
  view.unmount()
})
