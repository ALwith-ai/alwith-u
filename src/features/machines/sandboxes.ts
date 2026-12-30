import { invoke } from "@tauri-apps/api/core"

import { platformApiRequest } from "@/features/auth/store"

import { closeMachineWindow, type Machine } from "./machine"

/** A sandbox of the account's in the cloud. `invitation` is the line to pair with, while it serves. */
export type Sandbox = {
  id: string
  name: string
  state: "running" | "starting" | "stopped"
  invitation: string | null
}

const SANDBOXES = "/api/v1/sandboxes"

export const listSandboxes = () => platformApiRequest<Sandbox[]>(SANDBOXES, "GET")
export const createSandbox = (name: string) => platformApiRequest<Sandbox>(SANDBOXES, "POST", { name })
/** Runs it again when it was stopped, as it is after it has been idle; answers once it serves. */
export const startSandbox = (id: string) => platformApiRequest<Sandbox>(`${SANDBOXES}/${id}/start`, "POST")

const machineOf = (invitation: string, name: string): string => {
  const fingerprint = new URLSearchParams(new URL(invitation).hash.slice(1)).get("fingerprint")
  if (fingerprint === null) throw new Error(`Sandbox ${name} names no fingerprint`)
  return fingerprint.slice(0, 32)
}

/** Takes the sandbox away with everything it kept, and with it the machine this computer knew it as. */
export async function removeSandbox(sandbox: Sandbox): Promise<void> {
  if (sandbox.invitation !== null) {
    const id = machineOf(sandbox.invitation, sandbox.name)
    await closeMachineWindow(id)
    await invoke("machines_remove", { id })
  }
  await platformApiRequest<null>(`${SANDBOXES}/${sandbox.id}/remove`, "POST")
}

/** The sandbox as a machine this computer runs agents on: it is started when it does not serve, and added. */
export async function sandboxMachine(sandbox: Sandbox): Promise<{ sandbox: Sandbox; machine: Machine }> {
  const serving = sandbox.invitation === null ? await startSandbox(sandbox.id) : sandbox
  if (serving.invitation === null) throw new Error(`Sandbox ${sandbox.name} does not serve`)
  const id = machineOf(serving.invitation, serving.name)
  const machines = await invoke<Machine[]>("machines_add", { line: serving.invitation })
  const machine = machines.find((known) => known.id === id)
  if (machine === undefined) throw new Error(`Sandbox ${sandbox.name} was not added`)
  return { sandbox: serving, machine }
}
