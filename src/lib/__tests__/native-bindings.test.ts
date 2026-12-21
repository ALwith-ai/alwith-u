import { afterEach, expect, test } from "bun:test"

import { commands as chat } from "@alwith/module-chat/commands"
import { emit } from "@tauri-apps/api/event"
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks"

import { commands, events } from "../../bindings"

/** Native and transport layers reject with plain values; tests reproduce that exactly. */
const nonError = (value: unknown): unknown => value

afterEach(clearMocks)

test("generated runtime commands preserve SDK names, argument casing and null results", async () => {
  const calls: Array<{ command: string; args: unknown }> = []
  mockIPC((command, args) => {
    calls.push({ command, args })
    return null
  })
  expect(await commands.runtimeStart("owner")).toBeNull()
  const line = JSON.stringify({ id: 1, method: "ping" })
  expect(await commands.runtimeSend(line, "owner")).toBeNull()
  expect(calls).toEqual([
    { command: "runtime_start", args: { connectionId: "owner" } },
    { command: "runtime_send", args: { connectionId: "owner", line } }
  ])
})

test("generated runtime events listen on the shared SDK wire names", async () => {
  mockIPC(() => null, { shouldMockEvents: true })
  const lines: string[][] = []
  const exits: unknown[] = []
  await events.runtimeLines.listen(({ payload }) => lines.push(payload))
  await events.runtimeExit.listen(({ payload }) => exits.push(payload))
  await emit("runtime:lines", ["frame"])
  await emit("runtime:exit", { code: null, signal: null })
  expect(lines).toEqual([["frame"]])
  expect(exits).toEqual([{ code: null, signal: null }])
})

test("generated commands preserve rejected native errors", async () => {
  const failure = { kind: "connection_replaced", message: "Window connection replaced" }
  mockIPC(() => {
    throw nonError(failure)
  })
  await expect(commands.runtimeSend("{}", "stale")).rejects.toEqual(failure)
})

test("chat plugin provider commands keep optional inputs and existing results", async () => {
  const calls: Array<{ command: string; args: unknown }> = []
  const snapshot = {
    revision: 1,
    appliedRevision: null,
    providers: {},
    customProviders: [],
    status: "pending",
    error: null
  }
  mockIPC((command, args) => {
    calls.push({ command, args })
    return snapshot
  })
  expect(await chat.providersSave("qwen", { apiKey: "test" }, 0)).toEqual<unknown>(snapshot)
  expect(calls[0]).toEqual({
    command: "plugin:alwith-chat|providers_save",
    args: { providerId: "qwen", input: { apiKey: "test" }, expectedRevision: 0 }
  })
})
