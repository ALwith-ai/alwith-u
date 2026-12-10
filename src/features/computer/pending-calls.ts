import type { AppState } from "@alwith/module-chat/client"
import { commands } from "@alwith/module-computer/commands"
import { createStore } from "zustand/vanilla"

export const pendingComputerCalls = createStore<readonly string[]>(() => [])
export const floatingPendingComputerCalls = createStore<readonly string[]>(() => [])

export const computerPreviewSessions = createStore<readonly string[]>(() => [])
export const floatingComputerPreviewSessions = createStore<readonly string[]>(() => [])

const stops = new Map<string, Promise<void>>()

/** Runtime completion clears the presentation, independently of tool promises. */
export function syncComputerPreviewRuns(runs: AppState["runStates"]) {
  const active = (id: string) => runs[id]?.state === "running" || runs[id]?.state === "requires_action"
  for (const id of stops.keys()) {
    if (!active(id)) stops.delete(id)
  }
  const current = computerPreviewSessions.getState()
  const next = current.filter(active)
  if (next.length !== current.length) computerPreviewSessions.setState(next, true)
}

/** Keep a stopped preview closed until Runtime finishes the turn, even if Codex calls another tool. */
export function stopComputerPreview(sessionId: string): Promise<void> {
  const pending = stops.get(sessionId)
  if (pending) return pending
  if (!computerPreviewSessions.getState().includes(sessionId)) return Promise.resolve()
  const stop = Promise.resolve()
    .then(() => commands.stopSession({ sessionId }))
    .then(() => {
      if (stops.get(sessionId) === stop)
        computerPreviewSessions.setState((ids) => ids.filter((id) => id !== sessionId), true)
    })
    .catch((error: unknown) => {
      if (stops.get(sessionId) === stop) stops.delete(sessionId)
      throw error
    })
  stops.set(sessionId, stop)
  return stop
}

const counts = new Map<string, number>()

/** The native lease can outlive an invocation. Track the actual tool promises. */
export async function trackComputerCall<T>(sessionId: string, invoke: () => Promise<T>): Promise<T> {
  if (!stops.has(sessionId) && !computerPreviewSessions.getState().includes(sessionId))
    computerPreviewSessions.setState([...computerPreviewSessions.getState(), sessionId], true)
  const count = counts.get(sessionId) ?? 0
  counts.set(sessionId, count + 1)
  if (count === 0) pendingComputerCalls.setState([...counts.keys()], true)
  try {
    return await invoke()
  } finally {
    const remaining = counts.get(sessionId)! - 1
    if (remaining === 0) {
      counts.delete(sessionId)
      pendingComputerCalls.setState([...counts.keys()], true)
    } else {
      counts.set(sessionId, remaining)
    }
  }
}
