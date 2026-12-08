import { isTauri } from "@tauri-apps/api/core"
import { info } from "@tauri-apps/plugin-log"

export type SessionActionOrigin = "chat-client" | "floating-chat" | "mobile" | "vibemon" | "gamepad" | "activity-list"

/** Diagnostic delivery must never delay or prevent a user's stop action. */
export async function traceSessionAction<T>(
  sessionId: string,
  operation: "session/cancel" | "session/close",
  origin: SessionActionOrigin,
  action: () => Promise<T>
): Promise<T> {
  const actionId = crypto.randomUUID()
  const started = performance.now()
  const record = (phase: "started" | "succeeded" | "failed"): void => {
    if (!isTauri()) return
    void info(
      `[alwith-action] ${JSON.stringify({ actionId, sessionId, operation, origin, phase, occurredAtMs: Date.now(), elapsedMs: Math.round(performance.now() - started) })}`
    ).catch((error: unknown) => console.error("Cannot record session action", error))
  }
  record("started")
  try {
    const result = await action()
    record("succeeded")
    return result
  } catch (error) {
    record("failed")
    throw error
  }
}
