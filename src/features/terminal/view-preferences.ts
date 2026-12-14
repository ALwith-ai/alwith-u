import type { TerminalSnapshot } from "@alwith/module-terminal"
import { terminalClient } from "@alwith/module-terminal/tauri"

import { openStore } from "@/lib/store"

type Descriptor = Pick<TerminalSnapshot, "terminalId" | "cwd" | "shell" | "title">
type Views = { version: 1; tabs: Descriptor[]; activeId: string | null }
const store = openStore("terminal-views")
/** Preferences contain view descriptors only, never commands, logs, environments or live process identities. */
export async function rememberTerminalViews(sessionId: string, activeId: string | null): Promise<void> {
  const tabs = (await terminalClient.directory(sessionId)).entries
    .filter((entry) => entry.interactive)
    .map(({ terminalId, cwd, shell, title }) => ({
      terminalId,
      cwd,
      shell,
      title
    }))
  await store.set(sessionId, { version: 1, tabs, activeId } satisfies Views)
}
export async function restoreTerminalViews(sessionId: string): Promise<string | null> {
  const saved = await store.get<Views>(sessionId)
  if (!saved) return null
  if (
    saved.version !== 1 ||
    !Array.isArray(saved.tabs) ||
    (saved.activeId !== null && typeof saved.activeId !== "string")
  )
    throw new Error("Invalid terminal view preferences")
  const { entries: existing } = await terminalClient.directory(sessionId)
  for (const tab of saved.tabs) {
    if (
      ![tab.terminalId, tab.cwd, tab.shell, tab.title].every((value) => typeof value === "string" && value.length > 0)
    )
      throw new Error("Invalid terminal view descriptor")
    if (existing.some((entry) => entry.terminalId === tab.terminalId)) continue
    const registered = await terminalClient.register({
      sessionId,
      terminalId: tab.terminalId,
      cwd: tab.cwd,
      shell: tab.shell
    })
    if (registered.title !== tab.title) await terminalClient.rename(registered, tab.title)
  }
  return saved.activeId
}
/** A draft replaced by another, as when its model changes, hands its terminals and their saved views to the new one. */
export async function adoptConversationTerminals(sessionId: string, intoSessionId: string): Promise<void> {
  await terminalClient.adoptSession(sessionId, intoSessionId)
  const saved = await store.get<Views>(sessionId)
  if (saved) await store.set(intoSessionId, saved)
  await store.delete(sessionId)
}
export async function closeConversationTerminals(sessionId: string): Promise<void> {
  await terminalClient.closeSession(sessionId)
  await store.delete(sessionId)
}
