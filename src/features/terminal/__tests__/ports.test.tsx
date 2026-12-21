import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { mergeListeningPorts, useTerminalPorts } from "../ports"

const mocks = vi.hoisted(() => ({ read: vi.fn(), native: true, log: vi.fn() }))
await vi.mock("@alwith/module-terminal/tauri", () => ({
  terminalClient: { subscribePorts: mocks.read }
}))
const stop = vi.fn()
let push: (rows: { sessionId: string; ports: number[] }[]) => void
let fail: (error: Error) => void
await vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => mocks.native }))
await vi.mock("@/lib/background-errors", () => ({ logBackgroundError: mocks.log }))
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.native = true
  mocks.read.mockImplementation((_ids, listener: typeof push, onError: typeof fail) => {
    push = listener
    fail = onError
    return stop
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test("subscribes once without a terminal view and removes stopped services", async () => {
  const view = renderHook(() => useTerminalPorts(["b", "a", "a"]))
  act(() =>
    push([
      { sessionId: "a", ports: [41001] },
      { sessionId: "b", ports: [41002] }
    ])
  )
  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(["a", "b"], push, fail)
  expect(view.result.current).toEqual({ a: [41001], b: [41002] })
  expect(mergeListeningPorts([41003, 41001], view.result.current.a)).toEqual([41001, 41003])
  act(() =>
    push([
      { sessionId: "a", ports: [] },
      { sessionId: "b", ports: [41002] }
    ])
  )
  await act(() => vi.advanceTimersByTimeAsync(10000))
  expect(mocks.read).toHaveBeenCalledOnce()
  expect(view.result.current).toEqual({ a: [], b: [41002] })
  view.unmount()
  expect(stop).toHaveBeenCalledOnce()
})

test("late responses cannot move ports into another conversation", () => {
  const view = renderHook(({ ids }) => useTerminalPorts(ids), {
    initialProps: { ids: ["a"] }
  })
  const complete = push
  view.rerender({ ids: ["b"] })
  act(() => push([{ sessionId: "b", ports: [42002] }]))
  expect(view.result.current).toEqual({ b: [42002] })
  act(() => {
    complete([{ sessionId: "a", ports: [42001] }])
  })
  expect(view.result.current).toEqual({ b: [42002] })
})

test("failed scans do not prevent recovery on the same stream", () => {
  const view = renderHook(() => useTerminalPorts(["a"]))
  fail(new Error("PORT_SCAN_FAILED: denied"))
  expect(mocks.log).toHaveBeenCalledOnce()
  act(() => push([{ sessionId: "a", ports: [43001] }]))
  expect(view.result.current).toEqual({ a: [43001] })
})

test("browser previews do not invoke the native port scanner", () => {
  mocks.native = false
  const view = renderHook(() => useTerminalPorts(["a"]))
  expect(mocks.read).not.toHaveBeenCalled()
  expect(view.result.current).toEqual({})
})
