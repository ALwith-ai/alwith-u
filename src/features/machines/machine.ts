// Another machine this computer runs agents on: a desktop that lets other devices in, or a sandbox.
// Each has a window of its own, whose client holds that machine's agent and no other.

import { invoke } from "@tauri-apps/api/core"
import { WebviewWindow } from "@tauri-apps/api/webviewWindow"

import { machineLaunch } from "@/lib/client"

/** What the settings page shows of a machine. Nothing here lets anyone in. */
export type Machine = { id: string; name: string; address: string }

type Held = { name: string; agentId: string; launch: typeof machineLaunch }

let held: Held | null = null

/** In a machine's own window, before anything connects: learns what its agent is held with. */
export async function holdMachine(): Promise<void> {
  held = await invoke<Held>("machine_launch")
  Object.assign(machineLaunch, held.launch)
  document.title = held.name
}

/** The machine of this window. */
export function heldMachine(): Held {
  if (held === null) throw new Error("This window holds no machine")
  return held
}

const label = (id: string) => `machine-${id}`

/** Shows the machine's window, which is made the first time. */
export async function openMachineWindow(machine: Machine): Promise<void> {
  const open = await WebviewWindow.getByLabel(label(machine.id))
  if (open !== null) {
    await open.unminimize()
    await open.show()
    await open.setFocus()
    return
  }
  const window = new WebviewWindow(label(machine.id), {
    url: "/machine.html",
    title: machine.name,
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 480,
    center: true
  })
  await new Promise<void>((resolve, reject) => {
    void window.once("tauri://created", () => resolve())
    void window.once("tauri://error", ({ payload }) => reject(new Error(String(payload))))
  })
}

/** Closes the machine's window, if it is open. */
export async function closeMachineWindow(id: string): Promise<void> {
  await (await WebviewWindow.getByLabel(label(id)))?.destroy()
}
