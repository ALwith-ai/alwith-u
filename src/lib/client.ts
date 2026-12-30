import { observeRunStates } from "@alwith/api"
import type { AppState, Session } from "@alwith/module-chat/client"
import { macProjectPaths } from "@alwith/module-chat/client"
import { createManagedProvidersPort } from "@alwith/module-chat/settings"
// The app-wide CodexClient instance and the React bindings to its store.
import { commands as computer } from "@alwith/module-computer/commands"
import { commands as device } from "@alwith/module-device/commands"
import { deviceBridge } from "@alwith/module-device/tauri"
import { generateImage } from "@alwith/module-media"
import { terminalClient } from "@alwith/module-terminal/tauri"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { useStore } from "zustand"

import { createBoardTools } from "@/agent/board-tools"
import { createDocsTools } from "@/agent/docs-tools"
import { boardService } from "@/features/board/service"
import { configureSessionInputConfig, readSessionInputMode } from "@/features/chat/composer/input-mode-config"
import { createComputerApplicationTools } from "@/features/computer/application-tools"
import { syncComputerPreviewRuns } from "@/features/computer/pending-calls"
import { computerRuntimeEnv } from "@/features/computer/runtime-config"
import { hostSessionContext } from "@/features/computer/session-context"
import { createDeviceTools } from "@/features/device/application-tools"
import { trackDraftLeases } from "@/features/device/draft-leases"
import { guideChapters, guideVersion } from "@/features/guide/content"
import { generatedImageStorage } from "@/features/images/generated-image-storage"
import { useImagePreferences } from "@/features/images/preferences"
import { createTerminalTools } from "@/features/terminal/tools"
import { adoptConversationTerminals, closeConversationTerminals } from "@/features/terminal/view-preferences"
import { createWebAutomationTools } from "@/features/web-automation/application-tools"
import { logBackgroundError } from "@/lib/background-errors"
import { RemoteChatClient } from "@/lib/chat-window-client"
import { DesktopCodexClient } from "@/lib/desktop-client"
import { isMac } from "@/lib/platform"
import { applyProvidersWhenIdle, isAccountModel, resolveSessionModel } from "@/lib/providers"
import { CODEX_AGENT_ID, runtimeClient } from "@/lib/runtime"
import { runtimeCapabilities } from "@/lib/runtime-capabilities"

const windowLabel = isTauri() ? getCurrentWebviewWindow().label : null

/** The window of another machine, named after it: its client holds that machine's agent and no other. */
const machine = windowLabel?.startsWith("machine-") ? windowLabel.slice("machine-".length) : null

/** What a machine's window starts its agent with. The window fills it in before it connects. */
export const machineLaunch: { engine: string; remote?: Record<string, unknown> } = { engine: "codex" }

export const client =
  windowLabel === "chat"
    ? new RemoteChatClient()
    : machine !== null
      ? // Nothing of this computer goes with it: no tools, no providers, no directories.
        new DesktopCodexClient(runtimeClient, { agentId: `machine:${machine}`, launch: machineLaunch })
      : new DesktopCodexClient(
          runtimeClient,
          {
            agentId: CODEX_AGENT_ID,
            launch: { engine: "codex", env: computerRuntimeEnv },
            applicationTools: async (selection) => [
              ...createDocsTools({ chapters: guideChapters, version: guideVersion }),
              ...createTerminalTools(terminalClient, selection.cwd),
              ...(isTauri() ? createBoardTools(boardService(selection.cwd)) : []),
              ...(isTauri() ? await createDeviceTools(selection.cwd) : []),
              ...(isTauri() ? await createComputerApplicationTools(selection) : []),
              ...(isTauri() && (await runtimeCapabilities()).embeddedBrowser ? createWebAutomationTools() : [])
            ],
            imageService: {
              inputMode: readSessionInputMode,
              selection: () => useImagePreferences.getState().selection,
              generateExternal: generateImage,
              storage: generatedImageStorage
            },
            projectPaths: isMac() ? macProjectPaths : undefined,
            resolveModel: async (model, purpose) => {
              const providers = await applyProvidersWhenIdle()
              // Create a reusable draft on the currently applied catalog. Prompt admission retries
              // the saved provider revision after active turns have finished.
              return providers.status === "pending" && purpose === "draft" && !isAccountModel(model)
                ? null
                : resolveSessionModel(model, providers, purpose)
            },
            sessionContext: hostSessionContext,
            revokeSessionAccess: async (sessionId) => {
              void computer.stopSession(sessionId).catch((error: unknown) => {
                console.error("Cannot release computer access", error)
              })
              await device.stopSession(sessionId).catch(() => undefined)
              if ((await runtimeCapabilities()).embeddedBrowser) await invoke("cef_browser_revoke", { sessionId })
            }
          },
          { closeSession: closeConversationTerminals, adoptSession: adoptConversationTerminals }
        )

if (!(client instanceof RemoteChatClient)) {
  client.store.subscribe((state, previous) => {
    if (state.runStates !== previous.runStates) syncComputerPreviewRuns(state.runStates)
  })
}

if (isTauri() && machine === null && client instanceof DesktopCodexClient) {
  const desktop = client
  trackDraftLeases(
    sessionStorage,
    () => desktop.state.draftSessions,
    (changed) =>
      desktop.store.subscribe((state, previous) => {
        if (state.draftSessions !== previous.draftSessions) changed()
      }),
    (sessionId) => device.stopSession(sessionId),
    async (from, to) => {
      const held = (await device.attachments()).filter(
        (entry) => entry.owner.type === "development_session" && entry.owner.id === from
      )
      // A device has one holder: the old draft lets go before the new one claims it.
      await device.stopSession(from)
      for (const entry of held) await deviceBridge(to).attach(entry.udid, entry.platform)
    },
    (error) => logBackgroundError("device-draft-lease", error)
  )
}

configureSessionInputConfig({
  read: (id) => client.readInputConfig(id),
  write: (id, preferences) => client.writeInputConfig(id, preferences)
})

/** Mirrors the Runtime's run states into the client store for the lifetime of the app. */
export async function watchRunStates(): Promise<() => void> {
  const stopRevoked = await createManagedProvidersPort().onRevoked((sessionIds) =>
    client.markAccountModelsUnavailable(sessionIds)
  )
  let stopEnterprise: (() => void) | undefined
  try {
    if (client instanceof DesktopCodexClient) {
      const desktop = client
      stopEnterprise = await listen<Parameters<DesktopCodexClient["observeEnterpriseRevocations"]>[0]>(
        "enterprise:sessions-revoked",
        ({ payload }) => desktop.observeEnterpriseRevocations(payload)
      )
    }
    const port = await runtimeClient()
    const watcher = observeRunStates(port, (sessions, source) =>
      client.applyRunStates(sessions, source === "snapshot" ? "snapshot" : undefined)
    )
    await watcher.ready
    return () => {
      watcher.dispose()
      stopEnterprise?.()
      stopRevoked()
    }
  } catch (error) {
    stopEnterprise?.()
    stopRevoked()
    throw error
  }
}

/** `done` clears only through the Runtime: a session someone looked at is read everywhere. The
 *  confirmation names the version on screen: a session that finished again since keeps its new `done`. */
export async function markRead(
  sessionId: string,
  version = client.state.runStates[sessionId]?.version ?? null
): Promise<void> {
  const port = await runtimeClient()
  await port.markRead(sessionId, version)
}

/** Close only this session; Runtime.stopSession would kill the shared Codex agent. */
export function useApp<T>(selector: (state: AppState) => T): T {
  return useStore(client.store, selector)
}

export function useSession(id: string | null): Session | null {
  return useStore(client.store, (state) => (id === null ? null : (state.sessions[id] ?? null)))
}
