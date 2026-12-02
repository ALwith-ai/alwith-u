import { createStore } from "zustand/vanilla"

export const pendingComputerCalls = createStore<readonly string[]>(() => [])
export const floatingPendingComputerCalls = createStore<readonly string[]>(() => [])

const counts = new Map<string, number>()

/** The native lease can outlive an invocation. Track the actual tool promises. */
export async function trackComputerCall<T>(sessionId: string, invoke: () => Promise<T>): Promise<T> {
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
