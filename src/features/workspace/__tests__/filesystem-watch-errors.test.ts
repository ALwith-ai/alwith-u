import { expect, mock, test, vi } from "bun:test"

import { commands } from "@alwith/module-fs/commands"
import { createTauriAdapter } from "@alwith/module-fs/tauri"

const native = vi.hoisted(() => ({ listen: vi.fn() }))
const actualApiEvent = await vi.importActual<object>("@tauri-apps/api/event")
await mock.module("@tauri-apps/api/event", () => ({ ...actualApiEvent, listen: native.listen }))

test("native watch errors invalidate the root before reporting and stop cleanly", async () => {
  let notify!: (event: { payload: { root: string; paths: string[]; error: string | null } }) => void
  const stop = vi.fn()
  native.listen.mockImplementation((_name: string, handler: typeof notify) => {
    notify = handler
    return Promise.resolve(stop)
  })
  const watch = vi.spyOn(commands, "workspaceWatch").mockResolvedValue(null)
  const changed = vi.fn()
  const error = vi.fn()
  try {
    const adapter = createTauriAdapter({ root: "/repo" })
    if (!adapter.watch) throw new Error("Missing watch adapter")
    const dispose = await adapter.watch("/repo", changed, error)
    notify({ payload: { root: "/other", paths: [], error: "Other root removed" } })
    expect(changed).not.toHaveBeenCalled()
    notify({ payload: { root: "/repo", paths: [], error: "Watched root removed" } })
    expect(changed).toHaveBeenCalledWith(["/repo"])
    expect(error).toHaveBeenCalledWith(new Error("Watched root removed"))
    const [path, , subscriptionId] = watch.mock.calls[0]
    dispose()
    expect(stop).toHaveBeenCalledOnce()
    expect(watch).toHaveBeenLastCalledWith(path, false, subscriptionId)
  } finally {
    watch.mockRestore()
  }
})
