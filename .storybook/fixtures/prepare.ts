import { drafts } from "@alwith/module-chat/conversation"
import { createPluginsStore } from "@alwith/module-chat/plugins"
import { sessionNavigationStore } from "@alwith/module-chat/session-list"
import { resetZoom } from "@alwith/module-desktop-shell/zoom"
import { toast } from "sonner"
import type { LoaderFunction } from "storybook/internal/types"

import { wallpaperController } from "../../src/features/appearance/wallpaper/controller"
import { navigationSoundStore } from "../../src/features/chat/codex/navigation-sound-store"
import { predictionPreference } from "../../src/features/chat/composer/prediction-preference"
import { pluginMarketplace, pluginsStore } from "../../src/features/plugins/instance"
import { sessionListClient } from "../../src/features/sessions/session-list-client"
import { useSessionsUiStore } from "../../src/features/sessions/store"
import { useChatWindowSurface } from "../../src/lib/chat-window-state"
import { settingsStore } from "../../src/lib/settings-store"
import { type AuthCase, demoUser, resetAuth, usePlatformAuth } from "./auth"
import { type ChatCase, makeSession, pendingAction, PROJECT_DIRECTORY, QUICK_DIRECTORY } from "./catalog"
import { resetChatWindow } from "./chat-window"
import { client, resetClient, runState, setForkScenario } from "./client"
import { type ComposerCase, resetComposer } from "./composer"
import { type DriveCase, resetDrive } from "./drive"
import { type ExtensionCase, resetExtensions } from "./extensions"
import { type FileCase, resetFiles, virtualFiles } from "./filesystem"
import { type GamepadCase, resetGamepad } from "./gamepad"
import { installNativeMock, resetNative, setComputerStatus } from "./native"
import { disposePlaybackClock } from "./playback-clock"
import { type PluginCase, type PluginOperation, type PluginSource, resetPlugins } from "./plugins"
import { type AccountCase, resetAccount } from "./settings-bridge"
import { resetUpdater, type UpdateCase } from "./updater"
import { resetVibemon, type VibemonCase } from "./vibemon"
import type { BubbleCase } from "./vibemon-session"

export interface PreviewState {
  bubbleCase?: BubbleCase
  gamepadCase?: GamepadCase
  platform?: "macos" | "windows" | "linux"
  globalAction?: "form" | "url" | "multipleForms"
  wallpaper?: "cover" | "contain" | "error"
  composerCase?: ComposerCase
  fileCase?: FileCase
  binaryFiles?: boolean
  page?: string
  chatCase?: ChatCase
  floatingChatCase?: ChatCase
  initialDirectory?: string | null
  sidebarView?: "collections" | "sessions" | "activity" | "drive"
  sidebarPinned?: boolean
  emptyThreads?: boolean
  connection?: "ready" | "connecting" | "disconnected" | "failed"
  pluginCase?: PluginCase
  pluginOperation?: PluginOperation
  pluginSource?: PluginSource
  extensionCase?: ExtensionCase
  driveCase?: DriveCase
  archiveCase?:
    | "list"
    | "empty"
    | "loading"
    | "many"
    | "loadError"
    | "restoring"
    | "restoreError"
    | "deleting"
    | "deleteError"
    | "partialDelete"
  extensionId?: string
  chatDetail?: "usage" | "usageWarning" | "usageCritical" | "usageFull" | "fork"
  authCase?: AuthCase
  accountCase?: AccountCase
  updateCase?: UpdateCase
  voiceCase?: import("./voice").VoiceCase
  providerCase?: import("./native").ProviderCase
  authError?: string | null
  authenticated?: boolean
  accountSignedIn?: boolean
  companyAccount?: boolean
  response?: "complete" | "permission" | "question" | "error"
  draftFailure?: string | null
  draftFailureCode?: number | null
  file?: string | null
  emptyFiles?: boolean
  computerCase?: "enabled" | "disabled" | "permissions" | "unavailable"
  vibemonCase?: VibemonCase
  settingsSection?: string
}
let stopPlugins = () => {}

export const preparePreview: LoaderFunction = async ({ args, globals }) => {
  toast.dismiss()
  disposePlaybackClock()
  const state = args as PreviewState
  setForkScenario(
    state.chatCase === "messageForkPending" ? "pending" : state.chatCase === "messageForkError" ? "error" : "ready"
  )
  resetNative(state.providerCase, state.voiceCase, globals.theme === "dark" ? "dark" : "light")
  resetGamepad(state.gamepadCase)
  installNativeMock(state.platform)
  await resetZoom()
  wallpaperController.bind().show(
    state.wallpaper
      ? {
          url: state.wallpaper === "error" ? "wallpaper:storybook-missing" : "wallpaper:storybook",
          fit: state.wallpaper === "contain" ? "contain" : "cover",
          brightness: 90,
          blur: 2
        }
      : null
  )
  const floatingCase = state.floatingChatCase ?? state.chatCase
  resetChatWindow(
    floatingCase && !["welcome", "project"].includes(floatingCase) ? floatingCase : null,
    floatingCase === "welcome" ? null : PROJECT_DIRECTORY,
    null,
    state.page === "floating" ? state.connection : undefined
  )
  useChatWindowSurface.setState({ sessionId: null, visible: false })
  resetClient({
    connection: state.connection,
    response: state.response,
    draftFailure: state.draftFailure,
    draftFailureCode: state.draftFailureCode
  })
  resetAuth(state.authenticated ?? state.page !== "login", state.authError, state.authCase)
  await resetVibemon(state.vibemonCase, state.bubbleCase)
  if (state.companyAccount === false)
    usePlatformAuth.setState({ user: { ...demoUser, login_email: "lin.ran@example.test" } })
  for (const key of Object.keys(localStorage)) if (key.startsWith("workspace:")) localStorage.removeItem(key)
  await resetFiles(state.emptyFiles, state.binaryFiles, state.fileCase)
  if (state.chatCase?.startsWith("files")) {
    const conflict = state.chatCase === "filesFailed" || state.chatCase === "filesPartial"
    virtualFiles.set(
      `${PROJECT_DIRECTORY}/docs/checklist.md`,
      new TextEncoder().encode(`# 交付清单\n- 页面梳理：${conflict ? "用户后续修改" : "已完成"}\n`)
    )
    virtualFiles.set(`${PROJECT_DIRECTORY}/docs/interaction.md`, new TextEncoder().encode("交互检查：已完成\n"))
  }
  resetComposer(state.composerCase)
  predictionPreference.setState({ enabled: true })
  resetDrive(state.driveCase)
  resetPlugins(state.pluginCase, state.pluginOperation, state.pluginSource)
  stopPlugins()
  const previewPlugins = createPluginsStore(client, pluginMarketplace, async () => [])
  pluginsStore.setState(previewPlugins.getState(), true)
  stopPlugins = previewPlugins.subscribe((next) => pluginsStore.setState(next, true))
  if (state.page !== "extensions" && state.pluginCase !== "loading") await pluginsStore.getState().refresh()
  await resetExtensions(state.extensionCase)
  await resetAccount(state.accountSignedIn, state.accountCase)
  resetUpdater(state.updateCase)
  await settingsStore.read()
  const url = new URL(window.location.href)
  if (state.page === "settings") url.searchParams.set("tab", state.settingsSection ?? "general")
  else url.searchParams.delete("tab")
  history.replaceState(null, "", url)
  navigationSoundStore.setState({ soundMode: "none" })
  drafts.clear()
  useSessionsUiStore.setState({
    view: state.sidebarView ?? "sessions",
    projectOpen: new Map([
      [PROJECT_DIRECTORY, true],
      [QUICK_DIRECTORY, true]
    ]),
    revealed: new Map(),
    activitySeen: new Map()
  })
  sessionNavigationStore(sessionListClient).set({ activityCollapsedGroups: new Set() })
  for (const chatCase of new Set([state.chatCase, state.floatingChatCase])) {
    if (!chatCase || chatCase === "welcome" || chatCase === "project") continue
    let session = makeSession(chatCase)
    // The agent's `prompt_suggestions_update` after a completed turn.
    if (state.composerCase === "prediction")
      session = {
        ...session,
        state: "idle",
        lastStopReason: "end_turn",
        promptSuggestions: [{ prompt: [{ type: "text", text: "请继续核对文件预览" }] }]
      }
    if (state.chatDetail?.startsWith("usage"))
      session = {
        ...session,
        usage: {
          used:
            state.chatDetail === "usageFull"
              ? 128000
              : state.chatDetail === "usageCritical"
                ? 118000
                : state.chatDetail === "usageWarning"
                  ? 110000
                  : 42000,
          size: 128000
        },
        lastTurnUsage: {
          inputTokens: 2400,
          outputTokens: 1250,
          cachedReadTokens: 8000,
          cachedWriteTokens: 0,
          totalTokens: 11650
        }
      }
    if (state.chatDetail === "fork" || chatCase === "messageForkOrigin" || chatCase === "messageForkSourceMissing")
      client.store.setState({
        forkOrigins: {
          [session.id]: {
            sourceId: chatCase === "messageForkSourceMissing" ? "missing-original" : "conversation",
            boundaryTurnId: `turn:${session.id}-user`
          }
        }
      })
    client.store.setState((previous) => ({ sessions: { ...previous.sessions, [session.id]: session } }))
    if (chatCase === "question" || chatCase === "questionUnavailable") {
      const asking = session.items.findLast((item) => item.kind === "assistant")
      client.store.setState({ actions: [pendingAction("question", session.id, asking?.id)] })
    }
    if (["permission", "form", "formQueue", "url"].includes(chatCase)) {
      const actionKind = chatCase === "formQueue" ? "form" : chatCase
      const action = pendingAction(actionKind as "permission" | "form" | "url", session.id)
      client.store.setState({
        actions:
          chatCase === "formQueue"
            ? [action, { ...action, id: `${action.id}-2` }, { ...action, id: `${action.id}-3` }]
            : [action]
      })
    }
    if (
      [
        "running",
        "streaming",
        "awaitingResponse",
        "compacting",
        "compacted",
        "steering",
        "reasoning",
        "tools",
        "plan",
        "question",
        "questionUnavailable",
        "questionAnswered",
        "activityEdit",
        "activityRun",
        "activitySearch",
        "activityWeb",
        "activityDelete",
        "activityMove",
        "completedActivities",
        "errorRetrying"
      ].includes(chatCase)
    )
      client.store.setState((previous) => ({
        runStates: { ...previous.runStates, [session.id]: runState(session.id, "running") }
      }))
  }
  if (state.globalAction) {
    const kind = state.globalAction === "multipleForms" ? "form" : state.globalAction
    const template = pendingAction(kind, "global")
    if (template.kind !== "elicitation") throw new Error("Global requests must use elicitation")
    const action = { ...template, sessionId: null }
    client.store.setState({
      actions: state.globalAction === "multipleForms" ? [action, { ...action, id: "global-form-2" }] : [action]
    })
  }
  if (state.emptyThreads) client.store.setState({ sessionList: [], runStates: {} })
  if (state.connection)
    client.store.setState({
      connection: state.connection,
      connectionError: state.connection === "failed" ? "无法连接到 Codex，请检查模型配置后重试。" : null,
      sessionListLoaded: state.connection !== "connecting",
      sessionListLoading: state.connection === "connecting"
    })
  if (state.archiveCase === "empty") client.store.setState({ archivedSessions: [] })
  if (state.archiveCase === "loading") client.listArchived = async () => new Promise(() => {})
  if (state.archiveCase === "loadError")
    client.listArchived = () => {
      return Promise.reject(new Error("归档加载失败，请检查连接后重试。"))
    }
  const remove = client.delete.bind(client)
  if (state.archiveCase === "restoring") client.unarchive = async () => new Promise(() => {})
  if (state.archiveCase === "restoreError")
    client.unarchive = () => {
      return Promise.reject(new Error("恢复失败，请稍后重试。"))
    }
  if (state.archiveCase === "deleting") client.delete = async () => new Promise(() => {})
  if (state.archiveCase === "deleteError")
    client.delete = () => {
      return Promise.reject(new Error("删除失败，请稍后重试。"))
    }
  if (state.archiveCase === "partialDelete") {
    const failedId = client.state.archivedSessions[0]?.sessionId
    client.delete = async (id) => {
      if (id === failedId) throw new Error("模拟单条删除失败")
      await remove(id)
    }
  }
  if (state.archiveCase === "many")
    client.store.setState((previous) => ({
      archivedSessions: Array.from({ length: 60 }, (_, index) => ({
        ...previous.archivedSessions[index % previous.archivedSessions.length],
        sessionId: `archived-${index}`
      }))
    }))
  if (state.computerCase === "enabled") setComputerStatus({ enabled: true })
  if (state.computerCase === "permissions")
    setComputerStatus({ permissions: { supported: true, accessibility: false, screenCapture: false } })
  if (state.computerCase === "unavailable") setComputerStatus({ available: false })
  return {}
}
