// @vitest-environment node
import { beforeEach, expect, test, vi } from "bun:test"

const { info } = vi.hoisted(() => ({ info: vi.fn<(...args: string[]) => Promise<void>>() }))
await vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }))
await vi.mock("@tauri-apps/plugin-log", () => ({ info }))
const { traceSessionAction } = await import("../session-action-trace")

beforeEach(() => {
  info.mockReset().mockResolvedValue()
})

test("intent and outcome share an identity and preserve the explicit target and origin", async () => {
  await expect(traceSessionAction("target", "session/cancel", "mobile", () => Promise.resolve(7))).resolves.toBe(7)
  const events = info.mock.calls.map(
    ([line]) => JSON.parse(line.slice("[alwith-action] ".length)) as { actionId: string }
  )
  expect(events).toHaveLength(2)
  expect(events[0]).toMatchObject({ sessionId: "target", origin: "mobile", phase: "started" })
  expect(events[1]).toMatchObject({ actionId: events[0].actionId, phase: "succeeded" })
})

test("a stuck logger cannot block cancellation and errors retain their original identity", async () => {
  info.mockImplementation(() => new Promise(() => {}))
  const failure = new Error("original")
  const action = vi.fn(() => Promise.reject(failure))
  await expect(traceSessionAction("target", "session/cancel", "floating-chat", action)).rejects.toBe(failure)
  expect(action).toHaveBeenCalledOnce()
  expect(info.mock.calls[1][0]).toContain('"phase":"failed"')
})
