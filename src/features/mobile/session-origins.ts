import type { SessionSummary } from "@alwith/module-chat/client"
import { commands } from "@alwith/module-mobile/commands"
import { listen } from "@tauri-apps/api/event"
import { create } from "zustand"

import { reportBackgroundError } from "@/lib/background-errors"

type MobileSessionOrigins = {
  ids: ReadonlySet<string>
  acceptedPreviews: ReadonlyMap<string, string | null>
}

export const useMobileSessionOrigins = create<MobileSessionOrigins>(() => ({
  ids: new Set(),
  acceptedPreviews: new Map()
}))

/** Only a confirmed image-only prompt is represented by a null preview. */
export function mobileTitlePreviews(
  history: readonly SessionSummary[],
  origins: MobileSessionOrigins
): Map<string, string | null> {
  const previews = new Map(origins.acceptedPreviews)
  for (const session of history) {
    if (!origins.ids.has(session.sessionId) || previews.has(session.sessionId)) continue
    const title = previewLine(session.title ?? "")
    if (title !== null) previews.set(session.sessionId, title)
  }
  return previews
}

function previewLine(text: string): string | null {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
  if (!firstLine) return null
  const characters = [...firstLine]
  return characters.length > 120 ? `${characters.slice(0, 119).join("")}…` : firstLine
}

export async function recordAcceptedMobileTitle(sessionId: string, text: string, hasImages: boolean): Promise<void> {
  const preview = previewLine(text)
  if (preview === null && !hasImages) return
  const current = useMobileSessionOrigins.getState()
  if (current.acceptedPreviews.has(sessionId)) return
  // The first prompt may arrive before the creation event refreshes the webview's origin list.
  if (!current.ids.has(sessionId) && !(await commands.bridgeMobileSessionIds()).includes(sessionId)) return
  useMobileSessionOrigins.setState((state) => {
    if (state.acceptedPreviews.has(sessionId)) return state
    return { acceptedPreviews: new Map(state.acceptedPreviews).set(sessionId, preview) }
  })
}

export async function initializeMobileSessionOrigins(): Promise<void> {
  let generation = 0
  async function refresh(): Promise<void> {
    const request = ++generation
    try {
      const ids = await commands.bridgeMobileSessionIds()
      if (request === generation) useMobileSessionOrigins.setState({ ids: new Set(ids) })
    } catch (error: unknown) {
      reportBackgroundError("mobile-session-origins", error)
    }
  }
  await listen("bridge:mobile-sessions-changed", () => void refresh())
  await refresh()
}
