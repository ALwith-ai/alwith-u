import { beforeEach, expect, test } from "bun:test"

import type { AppState } from "@alwith/module-chat/client"

import {
  computerPreviewSessions,
  pendingComputerCalls,
  syncComputerPreviewRuns,
  trackComputerCall
} from "../pending-calls"

beforeEach(() => {
  computerPreviewSessions.setState([], true)
  pendingComputerCalls.setState([], true)
})

function runs(states: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(states).map(([sessionId, state]) => [sessionId, { sessionId, state }])
  ) as AppState["runStates"]
}

test("only computer use opens a presentation; running and user input retain it until completion", async () => {
  syncComputerPreviewRuns(runs({ a: "running", b: "running" }))
  expect(computerPreviewSessions.getState()).toEqual([])
  await trackComputerCall("a", async () => {})
  expect(pendingComputerCalls.getState()).toEqual([])
  syncComputerPreviewRuns(runs({ a: "running", b: "done" }))
  expect(computerPreviewSessions.getState()).toEqual(["a"])
  syncComputerPreviewRuns(runs({ a: "requires_action" }))
  expect(computerPreviewSessions.getState()).toEqual(["a"])
  syncComputerPreviewRuns(runs({ a: "done" }))
  expect(computerPreviewSessions.getState()).toEqual([])
  syncComputerPreviewRuns(runs({ a: "running" }))
  expect(computerPreviewSessions.getState()).toEqual([])
})

test.each(["idle", "done", "removed"])("late tool completion cannot reopen a %s turn", async (state) => {
  const response = Promise.withResolvers<void>()
  const call = trackComputerCall("a", () => response.promise)
  syncComputerPreviewRuns(state === "removed" ? {} : runs({ a: state }))
  expect(computerPreviewSessions.getState()).toEqual([])
  response.resolve()
  await call
  expect(computerPreviewSessions.getState()).toEqual([])
  expect(pendingComputerCalls.getState()).toEqual([])
})
