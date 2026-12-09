import { requestVibemonView } from "@alwith/module-auth/vibemon/core"
import { hasAccount, isFormElicitation, watchSessionList } from "@alwith/module-chat/client"
import type { SessionSummary } from "@alwith/module-chat/client"
import {
  type ComposerDraft,
  exportDraft,
  type FormAction,
  importDraft,
  setComposerDraft
} from "@alwith/module-chat/conversation"
import { commands as mobile } from "@alwith/module-mobile/commands"
import { invoke, isTauri } from "@tauri-apps/api/core"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { info } from "@tauri-apps/plugin-log"
import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal, flushSync } from "react-dom"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useShallow } from "zustand/react/shallow"

import { commands, events } from "@/bindings"
import { Pane } from "@/components/alwith-ui/pane"
import { toolboxContentClassName } from "@/components/alwith-ui/toolbox-layout"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { SidebarInset } from "@/components/ui/sidebar"
import { WallpaperBackground } from "@/features/appearance/wallpaper/background"
import { useSidebarChatWindow } from "@/features/chat-window/use-sidebar-chat-window"
import { ActionCard, ElicitationFormDialog } from "@/features/chat/action-card"
import { ChatView } from "@/features/chat/chat-view"
import { MainInputModeProvider } from "@/features/chat/composer/input-mode"
import { DRAFT_SESSION_ID, DraftChat } from "@/features/chat/draft-chat"
import {
  type FolderChatTarget,
  latestFolderChat,
  matchesChatFolder,
  readChatFolders,
  sameChatDirectory
} from "@/features/chat/folder-chat"
import { newChatDirectory, newChatProjectId } from "@/features/chat/new-chat-directory"
import { ChatProjectMenu } from "@/features/chat/project-session-popover"
import { useDeviceWindowContext } from "@/features/device/window-routing"
import { useDriveArchive } from "@/features/drive/archive-runtime"
import { DriveDeleteConfirmation, DrivePage, DriveStatus, useDriveConnection } from "@/features/drive/drive"
import { resolveDriveFileLink } from "@/features/drive/files"
import { useDrivePluginBridge } from "@/features/drive/plugin-bridge-hook"
import { sendExtensionMessage, setExtensionDraft } from "@/features/extensions/chat/chat"
import { connectExtensionNavigation } from "@/features/extensions/chat/navigation"
import { ExtensionNavigation } from "@/features/extensions/extension-navigation"
import { ExtensionStatusBar } from "@/features/extensions/extension-outlets"
import { ExtensionMount, ExtensionPage } from "@/features/extensions/extension-view"
import { ExtensionsSection } from "@/features/extensions/extensions-section"
import { showExtensionLimitations } from "@/features/extensions/legacy/limitations"
import { reportExtensionError } from "@/features/extensions/runtime"
import { useExtensions } from "@/features/extensions/use-extensions"
import { AppStatusBar } from "@/features/layout/components/app-status-bar"
import { LeadingNavigation } from "@/features/layout/components/leading-navigation"
import { MainChatPresence } from "@/features/layout/components/main-chat-presence"
import { MainSidebarLayout } from "@/features/layout/components/main-sidebar-layout"
import { TrailingBoard } from "@/features/layout/components/trailing-board"
import { CommandPalette } from "@/features/palette/command-palette"
import { pluginMarketplace, pluginsStore } from "@/features/plugins/instance"
import { pluginCreatorDraft, pluginCreatorId } from "@/features/plugins/plugin-creator"
import { PluginsPage } from "@/features/plugins/plugins-page"
import { skillCreatorDraft } from "@/features/plugins/skill-creator"
import { ArchivedChatsPage } from "@/features/sessions/archived-chats-page"
import { recentMainActivity } from "@/features/sessions/recent-main-activity"
import { selectSession } from "@/features/sessions/select-session"
import { SessionSidebar } from "@/features/sessions/session-sidebar"
import { HotkeysDialog } from "@/features/settings/hotkeys-dialog"
import { StoryPage } from "@/features/story/story-page"
import { VibemonCenter } from "@/features/vibemon/vibemon-center"
import { useVoiceHandoff } from "@/features/voice/use-voice-handoff"
import { WorkspaceHeaderContext, WorkspaceSessionContext } from "@/features/workspace/context"
import { FileWorkspace } from "@/features/workspace/file-workspace"
import { errorMessage as describe, logBackgroundError, reportBackgroundError } from "@/lib/background-errors"
import { installChatShortcut, installLauncherShortcut } from "@/lib/chat-shortcut"
import {
  openChatWindow,
  releaseChatWindow,
  serveChatSurface,
  setChatWindowHostReady,
  syncChatWindowSurface
} from "@/lib/chat-window"
import { serveChatClient } from "@/lib/chat-window-client"
import { useMainWindowSurface } from "@/lib/chat-window-state"
import { client, markRead, useApp, useSession, watchRunStates } from "@/lib/client"
import { rateLimitResetClient, resetCreditsOf } from "@/lib/codex-rate-limit-reset"
import { prepareLauncher, serveLauncher, summonLauncher } from "@/lib/launcher-window"
import { watchForNotifications } from "@/lib/notifications"
import { type Preferences, savePreference } from "@/lib/preferences"
import { applyProvidersWhenIdle } from "@/lib/providers"
import { onHubExit } from "@/lib/runtime"
import { serveSettingsBridge } from "@/lib/settings-bridge"
import { useProviders } from "@/lib/use-providers"
import { useSurfaceOperation } from "@/lib/use-surface-operation"
import { useWindowFocus } from "@/lib/window-focus"
import { openSettingsWindow } from "@/lib/window-manager"

export function App({ initialPreferences }: { initialPreferences: Preferences }) {
  useDeviceWindowContext()
  useDriveConnection()
  useDrivePluginBridge()
  useDriveArchive()
  const { host: extensions, runtime: extensionRuntime, state: extensionState } = useExtensions()
  const { t } = useTranslation()
  const sidebarChatWindow = useSidebarChatWindow()
  const connection = useApp((state) => state.connection)
  const connectionError = useApp((state) => state.connectionError)
  const globalActions = useApp(useShallow((state) => state.actions.filter((action) => action.sessionId === null)))
  const globalForms = globalActions.filter(
    (action): action is FormAction => action.kind === "elicitation" && isFormElicitation(action.params)
  )
  const globalInlineActions = globalActions.filter((action) => !globalForms.some((form) => form.id === action.id))
  // Launch lands on the home screen like the official app; no thread is resumed until the
  // user opens one.
  const [driveSidebar, setDriveSidebar] = useState<HTMLDivElement | null>(null)
  const [workspaceToolbar, setWorkspaceToolbar] = useState<HTMLDivElement | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => {
    if (isTauri()) void mobile.bridgeSetActiveSession({ sessionId: selectedId })
  }, [selectedId])
  // DraftChat shows the live timeline while its composer finishes receipt handling.
  const [submittingDraftId, setSubmittingDraftId] = useState<string | null>(null)
  const [surfaceGeneration, setSurfaceGeneration] = useState(0)
  const voiceHandoff = useVoiceHandoff(selectedId, surfaceGeneration)
  const [chatRevealRequest, setChatRevealRequest] = useState(0)
  const [lastDirectory, setLastDirectory] = useState<string | null>(initialPreferences.lastProjectDirectory)
  const [draftFolder, setDraftFolder] = useState<FolderChatTarget | null>(null)
  const [revealFolder, setRevealFolder] = useState<FolderChatTarget | null>(null)
  const providerSnapshot = useProviders()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [hotkeysOpen, setHotkeysOpen] = useState(false)
  // Management pages share the leading screen; the offscreen chat stays mounted.
  const [view, setView] = useState<"chat" | "plugins" | "extensions" | "vibemon" | "archives" | "story" | "extension">(
    "chat"
  )
  const [leadingPage, setLeadingPage] = useState<"plugins" | "extensions" | "vibemon" | "archives">("extensions")
  const leading =
    view === "plugins" || view === "extensions" || view === "vibemon" || view === "extension" || view === "archives"
  const [extensionView, setExtensionView] = useState<string | null>(null)
  const openExtension = useCallback(
    (id: string): void => {
      const contribution = extensionRuntime.host.snapshot().views.find((item) => item.id === id)
      if (contribution)
        showExtensionLimitations(
          extensionRuntime.snapshot().native?.installations.find((item) => item.id === contribution.extensionId)
        )
      setExtensionView(id)
      setLeadingPage("extensions")
      setView("extension")
    },
    [extensionRuntime]
  )
  const openArchives = useCallback(() => {
    setLeadingPage("archives")
    setView("archives")
  }, [])
  const openPlugins = useCallback(() => {
    setLeadingPage("plugins")
    setView("plugins")
  }, [])
  const openExtensions = useCallback(() => {
    setLeadingPage("extensions")
    setView("extensions")
  }, [])
  const [vibemonVisited, setVibemonVisited] = useState(false)
  const openVibemon = useCallback(() => {
    setVibemonVisited(true)
    setLeadingPage("vibemon")
    setView("vibemon")
  }, [])
  const openLeading = useCallback((): void => {
    if (leadingPage === "extensions") openExtensions()
    else if (leadingPage === "vibemon") openVibemon()
    else if (leadingPage === "archives") openArchives()
    else openPlugins()
  }, [leadingPage, openExtensions, openVibemon, openArchives, openPlugins])
  const session = useSession(selectedId)
  const draftSessions = useApp((state) => state.draftSessions)
  const browserSessionTitles = useApp(
    useShallow((state) =>
      Object.fromEntries(Object.entries(state.sessions).map(([id, session]) => [id, session.title]))
    )
  )
  const { busy, operation } = useSurfaceOperation()
  // The selected session could not be reopened after a reconnect: it has no agent until a retry succeeds.
  const [restoreError, setRestoreError] = useState<{ sessionId: string; message: string } | null>(null)
  const extensionSession = useRef(session)
  extensionSession.current = session
  useEffect(() => {
    const dependencies = {
      session: (targetId: string) => {
        const target = client.state.sessions[targetId]
        return !operation.busy && extensionSession.current?.id === targetId && target?.attached && !target.readOnly
          ? { cwd: target.cwd }
          : null
      },
      skills: async (cwd: string) => {
        const catalog = await client.listSkills([cwd], true)
        return catalog.data.flatMap((entry) => entry.skills)
      },
      present: () => setView("chat"),
      prompt: async (targetId: string, prompt: string) => {
        await client.prompt(targetId, [{ type: "text", text: prompt }])
      },
      writeDraft: setComposerDraft
    }
    return connectExtensionNavigation({
      currentSession: () => {
        const selected = extensionSession.current
        return selected?.attached ? { id: selected.id, cwd: selected.cwd, title: selected.title ?? selected.id } : null
      },
      openView: openExtension,
      send: (id, text, required, check) => sendExtensionMessage(id, text, required, { ...dependencies, check }),
      setDraft: (id, text, required, check) => setExtensionDraft(id, text, required, { ...dependencies, check })
    })
  }, [openExtension, operation])
  const mainVisible = useMainWindowSurface((surface) => surface.visible && surface.sessionId === selectedId)
  const focused = useWindowFocus()

  const openSession = useCallback(
    (sessionRow: SessionSummary) =>
      selectSession(sessionRow, {
        connect: () => client.connect(),
        discardDraft: async (id) => {
          if (client.state.draftSessions[id] !== "main") await client.discardDraft("main")
        },
        unarchive: (id) => client.unarchive(id),
        release: releaseChatWindow,
        transferDraft: (id) => client.transferDraft(id, "main"),
        importDraft,
        include: (sessionRow) => client.includeSession(sessionRow),
        open: (id, cwd) => client.open(id, cwd),
        show: (id) => {
          setDraftFolder(null)
          setRevealFolder(null)
          setSurfaceGeneration((value) => value + 1)
          setView("chat")
          setSelectedId(id)
          setChatRevealRequest((value) => value + 1)
        },
        onOpenError: (error: unknown) => toast.error(describe(error))
      }),
    []
  )
  const select = useCallback(
    (sessionRow: SessionSummary) => {
      void operation.run(() => openSession(sessionRow)).catch((error: unknown) => toast.error(describe(error)))
    },
    [openSession, operation]
  )

  const [draftProjectId, setDraftProjectId] = useState<string | undefined>()
  const chooseDraftFolder = useCallback((directory: string | null, projectId?: string) => {
    setDraftProjectId(projectId)
    setLastDirectory(directory)
    void savePreference("lastProjectDirectory", directory).catch((error: unknown) => toast.error(describe(error)))
  }, [])

  const [draftCollection, setDraftCollection] = useState<{ id: string; generation: number } | null>(null)
  const startDraft = useCallback(
    async (
      directory: string | null,
      collectionId?: string,
      folder: FolderChatTarget | null = null,
      projectId?: string,
      initialDraft: ComposerDraft | null = null
    ) => {
      await client.discardDraft("main")
      setDraftCollection(collectionId === undefined ? null : { id: collectionId, generation: surfaceGeneration + 1 })
      chooseDraftFolder(directory, projectId)
      setDraftFolder(folder)
      setRevealFolder(null)
      importDraft(DRAFT_SESSION_ID, initialDraft)
      setSurfaceGeneration((value) => value + 1)
      setChatRevealRequest((value) => value + 1)
      setView("chat")
      setSelectedId(null)
    },
    [chooseDraftFolder, surfaceGeneration]
  )
  const newChatInDirectory = useCallback(
    (
      cwd?: string | null,
      collectionId?: string,
      projectId?: string,
      prepareInput?: () => ComposerDraft | Promise<ComposerDraft>
    ) => {
      if (operation.busy) return
      void operation
        .run(async () => {
          const inheritedProjectId =
            cwd === undefined ? newChatProjectId(client.state, "main", selectedId, draftProjectId) : projectId
          const directory = newChatDirectory(
            cwd === undefined ? (extensionSession.current?.cwd ?? lastDirectory) : cwd,
            client.state.projectContext,
            inheritedProjectId
          )
          const input = await prepareInput?.()
          await startDraft(directory, collectionId, null, inheritedProjectId, input)
        })
        .catch((error: unknown) => toast.error(describe(error)))
    },
    [lastDirectory, operation, startDraft, selectedId, draftProjectId]
  )

  const newChat = useCallback(() => newChatInDirectory(), [newChatInDirectory])

  const createPlugin = () =>
    newChatInDirectory(undefined, undefined, undefined, async () => {
      const installed = (await client.installedPlugins()).marketplaces
        .flatMap((marketplace) => marketplace.plugins)
        .find((plugin) => plugin.id === pluginCreatorId && plugin.installed)
      if (installed?.enabled && installed.availability === "AVAILABLE")
        return pluginCreatorDraft(t("plugins.createPrompt"), installed.interface)
      const page = await pluginMarketplace.searchPlugins({ searchTerm: "Plugin Creator" })
      const creator = page.data.find(({ plugin }) => plugin.id === pluginCreatorId)
      if (!creator || creator.plugin.availability !== "AVAILABLE" || creator.plugin.installPolicy === "NOT_AVAILABLE")
        throw new Error(t("plugins.createUnavailable"))
      await pluginsStore.getState().install({
        plugin: creator.plugin,
        marketplace: { name: creator.marketplaceName, path: creator.marketplacePath, interface: null, plugins: [] }
      })
      return pluginCreatorDraft(t("plugins.createPrompt"), creator.plugin.interface)
    })

  const chatInFolder = useCallback(
    (target: FolderChatTarget) => {
      if (operation.busy || submittingDraftId !== null) return
      void operation
        .run(async () => {
          await invoke<string>("draft_directory", { cwd: target.path })
          const active = extensionSession.current
          const isDraft = active === null || Boolean(client.state.draftSessions[active.id])
          const activeCwd = active?.cwd ?? lastDirectory ?? client.state.projectContext?.chatDirectory
          const sameProject = activeCwd !== undefined && sameChatDirectory(activeCwd, target.cwd)
          if (isDraft && sameProject) {
            setDraftFolder(target)
          } else {
            const preferences = await readChatFolders()
            if (!active || !matchesChatFolder(target, { sessionId: active.id, cwd: active.cwd }, preferences)) {
              await client.connect()
              // The native index filters cwd literally. Match Windows spelling variants on the returned rows.
              const indexedCwd = /^(?:[a-z]:|[/\\]{2})/i.test(target.cwd) ? undefined : target.cwd
              const indexes = await Promise.all([
                client.indexSessions(indexedCwd),
                client.indexSessions(indexedCwd, true)
              ])
              const previous = latestFolderChat(target, indexes.flat(), preferences)
              if (previous === undefined) await startDraft(target.cwd, undefined, target)
              else await openSession(previous)
            }
          }
          setView("chat")
          setChatRevealRequest((value) => value + 1)
          setRevealFolder({ ...target })
        })
        .catch((error: unknown) => toast.error(describe(error)))
    },
    [lastDirectory, openSession, operation, startDraft, submittingDraftId]
  )

  const draftCreated = useCallback((id: string) => {
    setSelectedId(id)
  }, [])

  useEffect(() => {
    let disposed = false
    const shortcut = installChatShortcut(() => {
      void openChatWindow().catch((error) => toast.error(describe(error)))
    })
    const ready = (async () => {
      const stopClient = await serveChatClient(client, undefined, (error) => toast.error(describe(error)))
      const stopSurface = await serveChatSurface(async (action) => {
        switch (action.type) {
          case "vibemon": {
            if (action.view !== "pull" && action.view !== "equip") throw new Error("Invalid Vibémon view")
            flushSync(() => {
              requestVibemonView(action.view)
              openVibemon()
            })
            const win = getCurrentWebviewWindow()
            await win.unminimize()
            await win.show()
            await win.setFocus()
            return null
          }
          case "present":
            return operation.run(async () => {
              const transfer = action.transfer
              if (!transfer) throw new Error("Returning to main requires a chat transfer")
              await client.connect()
              if (transfer.sessionId !== null) {
                if (transfer.cwd === null) throw new Error("A chat session must have a working directory")
                await client.transferDraft(transfer.sessionId, "main")
                void client.open(transfer.sessionId, transfer.cwd).catch((error) => toast.error(describe(error)))
              } else {
                await client.discardDraft("main")
              }
              importDraft(transfer.sessionId ?? DRAFT_SESSION_ID, transfer.draft)
              setLastDirectory(transfer.cwd)
              setDraftProjectId(
                transfer.projectId ??
                  (transfer.sessionId === null
                    ? undefined
                    : (client.state.draftProjectIds[transfer.sessionId] ?? undefined))
              )
              setSelectedId(transfer.sessionId)
              setSurfaceGeneration((value) => value + 1)
              setChatRevealRequest((value) => value + 1)
              setView("chat")
              const win = getCurrentWebviewWindow()
              await win.unminimize()
              await win.show()
              await win.setFocus()
              return null
            })
          case "markRead":
            await markRead(action.sessionId, action.version)
            return null
          case "shortcut":
            await shortcut.set(action.shortcut)
            return null
          default:
            throw new Error("Unsupported main window action")
        }
      }, resolveDriveFileLink)
      if (disposed) {
        stopClient()
        stopSurface()
        return () => {}
      }
      void syncChatWindowSurface().catch((error) => toast.error(describe(error)))
      void shortcut
        .set(initialPreferences.chatWindowShortcut ?? "Alt+Space", false)
        .catch((error) => toast.error(describe(error)))
      return () => {
        stopClient()
        stopSurface()
      }
    })()
    setChatWindowHostReady(ready)
    return () => {
      disposed = true
      void ready.then((stop) => stop()).catch((error) => toast.error(describe(error)))
      void shortcut.dispose().catch((error) => toast.error(describe(error)))
    }
  }, [initialPreferences.chatWindowShortcut, openVibemon, operation])

  // The launcher's requests reach the latest handlers without re-registering its global shortcut.
  const launcherHost = useRef({ openSession: (_sessionId: string) => {}, send: (_text: string) => {} })
  launcherHost.current = {
    openSession: (sessionId) => {
      const sessionRow = client.state.sessionList.find((listed) => listed.sessionId === sessionId)
      if (sessionRow === undefined) throw new Error(`The launcher opened an unknown chat: ${sessionId}`)
      select(sessionRow)
      void commands.showMainWindow().catch((error: unknown) => toast.error(describe(error)))
    },
    send: (text) => {
      void operation
        .run(async () => {
          const projectId = newChatProjectId(client.state, "main", selectedId, draftProjectId)
          await startDraft(
            newChatDirectory(extensionSession.current?.cwd ?? lastDirectory, client.state.projectContext, projectId),
            undefined,
            null,
            projectId
          )
          setComposerDraft(DRAFT_SESSION_ID, text)
          await commands.showMainWindow()
        })
        .catch((error: unknown) => toast.error(describe(error)))
    }
  }
  useEffect(() => {
    const report = (error: unknown) => toast.error(describe(error))
    const shortcut = installLauncherShortcut(() => {
      void summonLauncher(
        client.state.sessionList.map(({ sessionId, title, cwd }) => ({ sessionId, title: title ?? null, cwd }))
      ).catch(report)
    })
    const serving = serveLauncher({
      openSession: (sessionId) => launcherHost.current.openSession(sessionId),
      send: (text) => launcherHost.current.send(text)
    })
    void shortcut.set(initialPreferences.launcherShortcut ?? "Alt+Shift+Space", false).catch(report)
    // Created hidden ahead of the first summon, which then only shows it.
    void prepareLauncher().catch(report)
    return () => {
      void serving.then((stop) => stop()).catch(report)
      void shortcut.dispose().catch(report)
    }
  }, [initialPreferences.launcherShortcut])

  // Run states come over the Runtime port; a new port (after alwith-runtime restarted) needs a
  // new subscription, so the watch is restarted with every connect.
  const connect = useCallback(async () => {
    try {
      await client.connect()
      // Restore choices must be checked against the applied provider catalog.
      await applyProvidersWhenIdle()
      const selected = extensionSession.current
      if (selected && !client.state.sessions[selected.id]?.attached) {
        try {
          await client.open(selected.id, selected.cwd)
        } catch (error) {
          setRestoreError({ sessionId: selected.id, message: describe(error) })
          throw error
        }
      }
      setRestoreError(null)
      void info(`connected to ${client.state.agent?.info.name} ${client.state.agent?.info.version}`)
    } catch (error) {
      if (client.state.connection === "failed" || client.state.connection === "disconnected")
        logBackgroundError("runtime-connect", error)
      else reportBackgroundError("provider-startup", error)
    }
  }, [])

  useEffect(() => {
    if (connection === "disconnected") void connect()
  }, [connection, connect])

  useEffect(() => {
    if (connection === "ready") return watchSessionList(client)
  }, [connection])

  useEffect(() => {
    if (focused && connection === "ready" && client.state.sessionListLoaded)
      void client.listSessions({ reset: true }).catch(() => undefined)
  }, [focused, connection])

  // Either window can reconnect the owner; refresh Runtime subscriptions for every ready port.
  useEffect(() => {
    if (connection !== "ready") return
    const stop = watchRunStates()
    void stop.catch((error: unknown) => toast.error(describe(error)))
    return () => {
      void stop.then(
        (unsubscribe) => unsubscribe(),
        () => undefined
      )
    }
  }, [connection])

  // Passive history replay and draft initialization never overwrite the user's last choice.
  useEffect(() => {
    client.setModelSelections(initialPreferences.modelSelections)
    let saving = Promise.resolve()
    const models = { ...initialPreferences.modelSelections }
    return client.onConfirmedModel((owner, model) => {
      models[owner] = model
      const selection = { ...models }
      saving = saving
        .then(() => savePreference("modelSelections", selection))
        .catch((error) => {
          toast.error(describe(error))
        })
    })
  }, [initialPreferences.modelSelections])

  // The settings window has no agent connection of its own: it asks this window for the
  // engine identity and for sign-out, and provider keys saved there are applied here.
  useEffect(() => {
    const stopBridge = serveSettingsBridge({
      agent: () => {
        const agent = client.state.agent
        if (client.state.connection !== "ready" || !agent?.info) return null
        return {
          name: agent.info.title ?? agent.info.name,
          version: agent.info.version,
          authMethods: agent.authMethods ?? [],
          actions: client.state.actions.filter((action) => action.sessionId === null)
        }
      },
      subscribe: (listener) => client.store.subscribe(listener),
      logout: async () => {
        await client.logout()
        pluginsStore.getState().catalog.getState().clearHome()
      },
      login: async (methodId, extra) => {
        await client.login(methodId, extra)
        pluginsStore.getState().catalog.getState().clearHome()
      },
      respond: (actionId, answer) => client.respond(actionId, answer),
      resetRateLimits: async ({ accountKey, ...attempt }) => {
        const resetClient = rateLimitResetClient(client)
        if (!resetClient) throw new Error("Codex usage reset is unavailable")
        const [account, usage] = await Promise.all([client.readAccount(), resetClient.readRateLimitsResponse()])
        if (resetCreditsOf(account, usage)?.accountKey !== accountKey) throw new Error("The ChatGPT account changed")
        return (await resetClient.consumeRateLimitResetCredit(attempt)).outcome
      },
      account: async () => {
        if (client.state.connection !== "ready" || !hasAccount(client.state.agent)) return null
        const account = client.readAccount()
        const resetClient = rateLimitResetClient(client)
        if (resetClient) {
          const [identity, usage] = await Promise.all([account, resetClient.readRateLimitsResponse().catch(() => null)])
          return {
            account: identity,
            rateLimits: usage?.rateLimits ?? null,
            resetCredits: usage ? resetCreditsOf(identity, usage) : null
          }
        }
        const [identity, rateLimits] = await Promise.all([account, client.readRateLimits().catch(() => null)])
        return { account: identity, rateLimits }
      },
      onRateLimits: (listener) => client.onRateLimits(listener)
    })
    return () => {
      stopBridge()
    }
  }, [])

  useEffect(() => {
    void connect()
    const stopNotifications = watchForNotifications(client)
    // alwith-runtime gone: the port is reset, the client drops to "disconnected", and Reconnect
    // asks Rust for a fresh alwith-runtime.
    const stopHubExit = onHubExit((exit) => {
      toast.error(t("connection.runtimeExited", { code: exit.code ?? exit.signal ?? "?" }))
      client.disconnect()
    })
    return () => {
      stopNotifications()
      void stopHubExit.then((stop) => stop())
    }
  }, [connect, t])

  // Native menu items (macOS, Linux) arrive as events; where there is no native menu
  // (Windows) the keyboard handler below covers the same shortcuts.
  useEffect(() => {
    const webview = getCurrentWebviewWindow()
    const listeners = Promise.all([
      webview.listen<null>(events["menu:new-chat"].name, () => void newChat()),
      webview.listen<null>(events["menu:open-settings"].name, () => void openSettingsWindow()),
      webview.listen<null>(events["menu:command-palette"].name, () => setPaletteOpen((open) => !open)),
      webview.listen<null>(events["menu:open-hotkeys"].name, () => setHotkeysOpen(true))
    ])
    return () => {
      void listeners.then((stops) => {
        for (const stop of stops) stop()
      })
    }
  }, [newChat])

  useEffect(() => {
    if (!navigator.platform.includes("Win")) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey) return
      if (event.key === "n") {
        event.preventDefault()
        void newChat()
      } else if (event.key === "k") {
        event.preventDefault()
        setPaletteOpen((open) => !open)
      } else if (event.key === ",") {
        event.preventDefault()
        void openSettingsWindow()
      } else if (event.key === "/") {
        event.preventDefault()
        setHotkeysOpen(true)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [newChat])

  const main = (() => {
    // The engine starts in the background; the home screen is there from the first frame, as
    // in Desktop and the official app. Only a failed or dropped connection says so, inline.
    const offline = connection === "failed" || connection === "disconnected"
    const connectionNotice = offline ? (
      <div className="mx-auto w-full max-w-3xl px-6 pt-12">
        <Alert variant="destructive">
          <AlertTitle>{connection === "failed" ? t("connection.failed") : t("connection.disconnected")}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            {connectionError !== null && <span className="font-mono">{connectionError}</span>}
            <Button size="sm" variant="outline" onClick={() => void connect()}>
              {t("connection.reconnect")}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    ) : null
    if (view === "story") return <StoryPage />
    // Keyed: the thread and the composer keep per-session state (draft, scroll memory) and start fresh per session.
    const moveToWindow = (): void => {
      void operation
        .run(async () => {
          await openChatWindow({
            sessionId: selectedId,
            cwd: session?.cwd ?? lastDirectory,
            projectId: selectedId === null ? draftProjectId : (client.state.draftProjectIds[selectedId] ?? undefined),
            draft: await exportDraft(selectedId ?? DRAFT_SESSION_ID)
          })
          const replacement = recentMainActivity(client.state, selectedId)
          setSelectedId(replacement?.sessionId ?? null)
          importDraft(DRAFT_SESSION_ID, null)
          setSurfaceGeneration((value) => value + 1)
          // The handoff is accepted before replacing the source, even when restoring history fails.
          if (replacement) {
            setLastDirectory(replacement.cwd)
            void client.open(replacement.sessionId, replacement.cwd).catch((error) => toast.error(describe(error)))
          }
        })
        .catch((error) => toast.error(describe(error)))
    }
    const newProjectChat = newChat

    const deleted = (sessionId: string): void => {
      setSelectedId((current) => (current === sessionId ? null : current))
    }
    if (session !== null && !draftSessions[session.id] && submittingDraftId !== session.id)
      return (
        <>
          {/* A dropped connection is said where the user is, with the way back; so is a conversation that did not restore. */}
          {(offline || (restoreError?.sessionId === session.id && !session.attached && !session.restoring)) && (
            <div className="flex items-center justify-between gap-2 px-4 py-2 text-sm" role="status">
              <span className="min-w-0 truncate">
                {offline
                  ? [connection === "failed" ? t("connection.failed") : t("connection.disconnected"), connectionError]
                      .filter(Boolean)
                      .join(": ")
                  : restoreError?.message}
              </span>
              <Button variant="outline" size="sm" onClick={() => void connect()}>
                {t("connection.reconnect")}
              </Button>
            </div>
          )}
          <ChatView
            key={`${session.id}-${surfaceGeneration}`}
            session={session}
            voiceResume={voiceHandoff.resume}
            inputDisabled={busy}
            projectMenu={
              <ChatProjectMenu
                cwd={session.cwd}
                currentSessionId={session.id}
                onSelect={select}
                onNewChat={newProjectChat}
              />
            }
            onSelectSession={select}
            visible={view === "chat"}
            onOpenWindow={moveToWindow}
            onNewChat={newProjectChat}
            onDeleted={deleted}
          />
        </>
      )
    return (
      <>
        {connectionNotice}
        <DraftChat
          collectionId={draftCollection?.generation === surfaceGeneration ? draftCollection.id : undefined}
          owner="main"
          projectId={draftProjectId}
          inputDisabled={busy}
          key={`draft-${surfaceGeneration}`}
          onNewChat={newProjectChat}
          cwd={lastDirectory}
          projectMenu={
            <ChatProjectMenu
              cwd={lastDirectory}
              projectId={draftProjectId ?? null}
              currentSessionId={selectedId}
              onSelect={select}
              onNewChat={newProjectChat}
            />
          }
          onCwdChange={(directory, projectId) => {
            setDraftFolder((folder) =>
              folder !== null && directory !== null && sameChatDirectory(directory, folder.cwd) ? folder : null
            )
            setRevealFolder((folder) =>
              folder !== null && directory !== null && sameChatDirectory(directory, folder.cwd) ? folder : null
            )
            chooseDraftFolder(directory, projectId)
          }}
          onCreated={draftCreated}
          folder={draftFolder ?? undefined}
          onSendingChange={(id, sending) =>
            setSubmittingDraftId((current) => (sending ? id : current === id ? null : current))
          }
          onVoiceHandoff={voiceHandoff.accept}
          providerSnapshot={providerSnapshot}
          onOpenWindow={moveToWindow}
        />
      </>
    )
  })()

  const actionCards = globalInlineActions.length > 0 && (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 pt-12">
      {globalInlineActions.map((action) => (
        <ActionCard key={action.id} action={action} />
      ))}
    </div>
  )
  const globalFormDialog = globalForms[0] !== undefined && (
    <ElicitationFormDialog action={globalForms[0]} total={globalForms.length} />
  )

  return (
    <div className="h-full">
      <WallpaperBackground onError={reportExtensionError}>
        <MainSidebarLayout
          browserSessionTitles={browserSessionTitles}
          initialPinned={initialPreferences.sidebarPinned}
          initialPaneOrder={initialPreferences.paneOrder}
          screen={leading ? "leading" : "main"}
          onScreenChange={(screen) => {
            if (screen === "main") setView("chat")
            else openLeading()
          }}
          sidebar={
            <SessionSidebar
              screen={leading ? "leading" : "main"}
              leadingPage={leadingPage}
              selectedId={view === "chat" && mainVisible ? selectedId : null}
              onSelect={select}
              onNewChat={newChat}
              onSearch={() => setPaletteOpen(true)}
              onOpenVibemon={openVibemon}
              onOpenWindow={sidebarChatWindow.open}
              onNewProjectChat={newChatInDirectory}
              onOpenSettings={() => void openSettingsWindow()}
              onOpenPlugins={openExtensions}
              drivePanel={<div ref={setDriveSidebar} className="flex min-h-0 flex-1 flex-col overflow-hidden" />}
              onSwitchScreen={() => {
                if (leading) setView("chat")
                else openLeading()
              }}
            />
          }
          leading={
            <>
              <LeadingNavigation
                activePage={view === "extension" ? null : leadingPage}
                onOpenVibemon={openVibemon}
                onOpenArchives={openArchives}
                onOpenPlugins={openExtensions}
              >
                <ExtensionNavigation
                  host={extensions}
                  manifests={extensionState.native?.installations.map((item) => item.manifest) ?? []}
                  activeView={view === "extension" ? extensionView : null}
                  onOpenSurface={openExtension}
                  onError={reportExtensionError}
                />
              </LeadingNavigation>
              <SidebarInset className="main-chat-surface flex min-h-0 flex-col">
                {leading && actionCards}
                {view === "archives" && <ArchivedChatsPage />}
                {/* Atlas gestures and overview previews need the default page before navigation settles. */}
                <div
                  className={
                    (leadingPage === "plugins" || leadingPage === "extensions") && view !== "extension"
                      ? "flex min-h-0 flex-1 flex-col"
                      : "hidden"
                  }
                >
                  <PluginsPage
                    cwd={session?.cwd ?? lastDirectory}
                    active={view === "plugins" || view === "extensions"}
                    onOpenCatalog={openPlugins}
                    onCreatePlugin={createPlugin}
                    onCreateSkill={() =>
                      newChatInDirectory(undefined, undefined, undefined, () => skillCreatorDraft(t))
                    }
                    extensions={{
                      active: leadingPage === "extensions",
                      onOpen: openExtensions,
                      content: (
                        <Pane className="pe-0" viewportClassName="pe-0">
                          <div className={`${toolboxContentClassName} pt-8`}>
                            <ExtensionsSection onOpenSurface={openExtension} />
                          </div>
                        </Pane>
                      )
                    }}
                  />
                </div>
                {vibemonVisited && (
                  <div className={leadingPage === "vibemon" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                    <VibemonCenter active={view === "vibemon"} />
                  </div>
                )}
                {view === "extension" && extensionView !== null ? (
                  <ExtensionPage id={extensionView} onClose={() => setView("chat")} />
                ) : null}
              </SidebarInset>
            </>
          }
          trailing={<TrailingBoard onOpenVibemon={openVibemon} />}
          toolbar={
            <div className="flex shrink-0 items-center gap-2">
              <div ref={setWorkspaceToolbar} />
            </div>
          }
          statusBar={
            <AppStatusBar
              start={
                <ExtensionStatusBar views={extensions.views} renderView={(item) => <ExtensionMount id={item.id} />} />
              }
              end={<DriveStatus />}
            />
          }
          main={
            <SidebarInset className="main-chat-surface main-workspace-surface flex min-h-0 flex-col">
              <MainChatPresence sessionId={selectedId} chatView={view === "chat"} focused={focused} />
              {!leading && actionCards}
              <WorkspaceHeaderContext.Provider value={workspaceToolbar}>
                <WorkspaceSessionContext.Provider value={session?.id ?? null}>
                  <FileWorkspace
                    cwd={session?.cwd ?? lastDirectory}
                    chatRevealRequest={chatRevealRequest}
                    onChatInFolder={chatInFolder}
                    revealFolder={revealFolder}
                  >
                    <DriveDeleteConfirmation />
                    <MainInputModeProvider
                      key={surfaceGeneration}
                      sessionId={session?.id ?? null}
                      draft={session === null || Boolean(draftSessions[session.id]) || submittingDraftId === session.id}
                    >
                      <div className="flex min-h-0 flex-1 flex-col">{main}</div>
                    </MainInputModeProvider>
                    {driveSidebar &&
                      createPortal(
                        <DrivePage
                          currentProject={session?.cwd ?? lastDirectory}
                          currentSessionId={selectedId}
                          onSelectSession={select}
                          onOpenProject={(root) =>
                            operation.run(async () => {
                              await client.discardDraft("main")
                              flushSync(() => {
                                chooseDraftFolder(root.localPath)
                                setDraftFolder(null)
                                setRevealFolder(null)
                                importDraft(DRAFT_SESSION_ID, null)
                                setSurfaceGeneration((value) => value + 1)
                                setSelectedId(null)
                                setView("chat")
                              })
                            })
                          }
                        />,
                        driveSidebar
                      )}
                  </FileWorkspace>
                </WorkspaceSessionContext.Provider>
              </WorkspaceHeaderContext.Provider>
            </SidebarInset>
          }
        >
          {sidebarChatWindow.confirmation}
          <HotkeysDialog open={hotkeysOpen} onOpenChange={setHotkeysOpen} />
          {globalFormDialog}
          <CommandPalette
            open={paletteOpen}
            onOpenChange={setPaletteOpen}
            onNewChat={newChat}
            onOpenSettings={() => void openSettingsWindow()}
            onOpenPlugins={openPlugins}
            onOpenHotkeys={() => setHotkeysOpen(true)}
            onOpenExtension={openExtension}
            onSelect={select}
          />
        </MainSidebarLayout>
      </WallpaperBackground>
    </div>
  )
}
