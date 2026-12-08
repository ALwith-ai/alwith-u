import type { AppState } from "@alwith/module-chat/client"
import { createStore } from "zustand/vanilla"

export const pendingComputerCalls = createStore<readonly string[]>(() => [])
export const floatingPendingComputerCalls = createStore<readonly string[]>(() => [])

export const computerPreviewSessions = createStore<readonly string[]>(() => [])
export const floatingComputerPreviewSessions = createStore<readonly string[]>(() => [])

/** Runtime completion clears the presentation, independently of tool promises. */
export function syncComputerPreviewRuns(runs: AppState["runStates"]) {
  const current = computerPreviewSessions.getState()
  const next = current.filter((id) => runs[id]?.state === "running" || runs[id]?.state === "requires_action")
  if (next.length !== current.length) computerPreviewSessions.setState(next, true)
}

const counts = new Map<string, number>()

/** The native lease can outlive an invocation. Track the actual tool promises. */
export async function trackComputerCall<T>(sessionId: string, invoke: () => Promise<T>): Promise<T> {
  if (!computerPreviewSessions.getState().includes(sessionId))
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
