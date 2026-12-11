import type { DeviceBridge } from "@alwith/module-device/preview"

type Target = { sessionId: string; ready?: Promise<void> }
type PendingAttachment = { target: Target }

const pending = new Set<PendingAttachment>()
const handoffs = new Map<string, Target>()

/** Continue an explicit panel attachment if its draft is replaced during preparation. */
export async function attachWorkspaceDevice(
  sessionId: string,
  attach: (sessionId: string) => ReturnType<DeviceBridge["attach"]>,
  onHandoffError: (error: unknown) => void
): ReturnType<DeviceBridge["attach"]> {
  const operation = { target: handoffs.get(sessionId) ?? { sessionId } }
  pending.add(operation)
  try {
    for (;;) {
      const target = operation.target
      try {
        if (target.ready) await target.ready
        if (operation.target !== target) continue
        const attachment = await attach(target.sessionId)
        if (operation.target === target) return attachment
      } catch (error) {
        if (operation.target === target) throw error
      }
    }
  } catch (error) {
    if (operation.target.sessionId !== sessionId) onHandoffError(error)
    throw error
  } finally {
    pending.delete(operation)
  }
}

/** Wait for revocation of the retired draft before asking the successor to claim the device. */
export function handoffDraftDeviceAttachments(from: string, to: string, retire: () => Promise<void>): Promise<void> {
  const ready = Promise.resolve().then(retire)
  const target = { sessionId: to, ready }
  handoffs.set(from, target)
  for (const operation of pending) {
    if (operation.target.sessionId === from) operation.target = target
  }
  return ready.finally(() => handoffs.delete(from))
}
