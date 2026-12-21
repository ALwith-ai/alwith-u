import type { SessionSummary } from "@alwith/module-chat/client"
import { exportDraft, importDraft } from "@alwith/module-chat/conversation"
import { desktopDefaults } from "@nyssance/atlas/layout"
import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { platform } from "@tauri-apps/plugin-os"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useStore } from "zustand"

import { events } from "@/bindings"
import { ErrorBoundary } from "@/components/error-boundary"
import { Button } from "@/components/ui/button"
import { usePlatformAuth } from "@/features/auth/store"
import { ChatView } from "@/features/chat/chat-view"
import { DRAFT_SESSION_ID, DraftChat } from "@/features/chat/draft-chat"
import { ChatOpenLocalLinkContext } from "@/features/chat/file-actions"
import { newChatDirectory, newChatProjectId } from "@/features/chat/new-chat-directory"
import { ChatProjectMenu } from "@/features/chat/project-session-popover"
import { ChatWindowVibemonButton } from "@/features/vibemon/chat-window-vibemon-button"
import {
  registerVibemonSurface,
  restoreVibemonAfterChat,
  suspendVibemonForChat
} from "@/features/vibemon/window-client"
import { useVoiceHandoff } from "@/features/voice/use-voice-handoff"
import { errorMessage, logBackgroundError } from "@/lib/background-errors"
import {
  announceChatReady,
  type ChatTransfer,
  presentChatWindow,
  publishChatWindowSurface,
  requestChatSurface,
  serveChatSurface
} from "@/lib/chat-window"
import { chooseFolder } from "@/lib/choose-folder"
import { client, useApp, useSession } from "@/lib/client"
import type { Preferences } from "@/lib/preferences"
import { useProviders } from "@/lib/use-providers"
import { useSurfaceOperation } from "@/lib/use-surface-operation"
import { cn } from "@/lib/utils"
import { openSettingsWindow } from "@/lib/window-manager"

import { openChatWindowFile } from "./file-links"
import { chatWindowTransparency } from "./transparency-preference"
import { useChatWindowBackdrop } from "./use-chat-window-backdrop"
import { WindowResizeEdges } from "./window-resize-edges"

function report(error: unknown): void {
  toast.error(errorMessage(error))
}

function reportOpenError(error: unknown): void {
  logBackgroundError("chat-window/open-session", errorMessage(error))
  report(error)
}

async function acknowledgeInMain(sessionId: string, version: number): Promise<void> {
  await requestChatSurface("main", { type: "markRead", sessionId, version })
}

export function ChatWindow({ preferences }: { preferences: Preferences }) {
  const { t } = useTranslation()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // DraftChat shows the live timeline while its composer finishes receipt handling.
  const [submittingDraftId, setSubmittingDraftId] = useState<string | null>(null)
  const [projectId, setProjectId] = useState<string | undefined>()
  const currentProjectId = useRef(projectId)
  currentProjectId.current = projectId
  const [cwd, setCwd] = useState<string | null>(preferences.lastProjectDirectory)
  const [generation, setGeneration] = useState(0)
  const currentGeneration = useRef(generation)
  currentGeneration.current = generation
  const voiceHandoff = useVoiceHandoff(selectedId, generation)
  const [ready, setReady] = useState(false)
  const [contentMounted, setContentMounted] = useState(false)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [headerTarget, setHeaderTarget] = useState<HTMLDivElement | null>(null)
  const current = useRef({ selectedId, cwd })
  current.current = { selectedId, cwd }
  const openFileLink = useCallback((path: string) => openChatWindowFile(path, current.current.selectedId), [])
  const connection = useApp((state) => state.connection)
  const session = useSession(selectedId)
  const draftSessions = useApp((state) => state.draftSessions)
  // A replacement is published before its retired id disappears and before
  // DraftChat receives the reply that binds the replacement to this surface.
  const replacingDraft = session === null && Object.values(draftSessions).includes("chat")
  const surfaceRevision = useRef(0)
  const providers = useProviders()
  const { busy, operation } = useSurfaceOperation()
  const transparent = useStore(chatWindowTransparency, (state) => state.transparent)
  const nativeFrame = isTauri() && platform() === "windows"
  const ensureBackdrop = useChatWindowBackdrop(transparent, desktopDefaults.surfaceRadius)

  const capture = useCallback(async (): Promise<ChatTransfer> => {
    const { selectedId, cwd } = current.current
    return {
      sessionId: selectedId,
      cwd: selectedId === null ? cwd : client.session(selectedId).cwd,
      projectId:
        selectedId === null ? currentProjectId.current : (client.state.draftProjectIds[selectedId] ?? undefined),
      draft: await exportDraft(selectedId ?? DRAFT_SESSION_ID)
    }
  }, [])

  const reconnect = useCallback(async (): Promise<void> => {
    try {
      await client.connect()
      if (current.current.selectedId === null) {
        const restored = await requestChatSurface("main", { type: "restore" })
        if (restored !== null) {
          current.current = { selectedId: restored.sessionId, cwd: restored.cwd }
          setCwd(restored.cwd)
          setProjectId(
            restored.projectId ??
              (restored.sessionId === null
                ? undefined
                : (client.state.draftProjectIds[restored.sessionId] ?? undefined))
          )
          setSelectedId(restored.sessionId)
        }
      }
      // During replacement, the owner may already hold the new draft while the
      // mounted surface is still awaiting its response. Do not resume the retired id.
      const preparingDraft = Object.values(client.state.draftSessions).includes("chat")
      const previousId = current.current.selectedId
      if (
        previousId !== null &&
        !client.state.sessions[previousId] &&
        client.state.sessionWindows[previousId] === undefined &&
        !preparingDraft
      ) {
        // Stopping an unsent draft removes it entirely: it has no saved thread
        // to resume. Keep the project, but prepare a fresh draft on presentation.
        current.current = { ...current.current, selectedId: null }
        setSelectedId(null)
        setGeneration((value) => value + 1)
      }
      const { selectedId, cwd } = current.current
      const target = selectedId === null ? undefined : client.state.sessions[selectedId]
      if (selectedId !== null && (!target || (!target.attached && !target.restoring)) && !preparingDraft) {
        const directory = target ? target.cwd : cwd
        if (directory === null) throw new Error("A chat session must have a working directory")
        void client.open(selectedId, directory).catch((error: unknown) => {
          if (current.current.selectedId === selectedId) setRestoreError(errorMessage(error))
          reportOpenError(error)
        })
      }
      setRestoreError(null)
      setContentMounted(true)
    } catch (error) {
      const message = errorMessage(error)
      logBackgroundError("chat-window/reconnect", message)
      setRestoreError(message)
      throw error
    }
  }, [])

  const hide = useCallback(async (restore = true): Promise<void> => {
    surfaceRevision.current++
    await getCurrentWebviewWindow().hide()
    await publishChatWindowSurface(current.current.selectedId, false)
    // Native hiding keeps the draft mounted so pending replacements still bind
    // their new session and carry the input forward while the window is hidden.
    if (usePlatformAuth.getState().user !== null) {
      await registerVibemonSurface("chat", current.current.selectedId, false)
      if (restore) await restoreVibemonAfterChat()
    }
  }, [])
  const returnToMain = useCallback(() => {
    void operation
      .run(async () => {
        await requestChatSurface("main", { type: "present", transfer: await capture() })
        await hide()
        surfaceRevision.current++
        current.current = { ...current.current, selectedId: null }
        await publishChatWindowSurface(null, false)
        setContentMounted(false)
        setSelectedId(null)
        setGeneration((value) => value + 1)
      })
      .catch(report)
  }, [capture, hide, operation])
  const newChat = useCallback(() => {
    if (operation.busy) return
    void operation
      .run(async () => {
        const selected = current.current.selectedId
        const nextProjectId = newChatProjectId(client.state, "chat", selected, currentProjectId.current)
        const directory = newChatDirectory(current.current.cwd, client.state.projectContext, nextProjectId)
        await client.discardDraft("chat")
        setCwd(directory)
        setProjectId(nextProjectId)
        setSelectedId(null)
        importDraft(DRAFT_SESSION_ID, null)
        setGeneration((value) => value + 1)
      })
      .catch(report)
  }, [operation])

  const newProject = useCallback(() => {
    const target = { ...current.current }
    const generation = currentGeneration.current
    const draft = target.selectedId === null || client.state.draftSessions[target.selectedId] === "chat"
    void chooseFolder(target.cwd)
      .then(async (directory) => {
        const sameDraft =
          draft &&
          (current.current.selectedId === null || client.state.draftSessions[current.current.selectedId] === "chat")
        if (
          directory === null ||
          currentGeneration.current !== generation ||
          (current.current.selectedId !== target.selectedId && !sameDraft) ||
          current.current.cwd !== target.cwd
        )
          return
        await operation.run(() => {
          setCwd(directory)
          setProjectId(undefined)
          if (current.current.selectedId === null || client.state.draftSessions[current.current.selectedId] === "chat")
            return Promise.resolve()
          setSelectedId(null)
          importDraft(DRAFT_SESSION_ID, null)
          setGeneration((value) => value + 1)
          return Promise.resolve()
        })
      })
      .catch(report)
  }, [operation])

  const deleted = useCallback(
    (sessionId: string) => {
      if (current.current.selectedId === sessionId) newChat()
    },
    [newChat]
  )

  const selectSession = useCallback(
    (sessionRow: SessionSummary) => {
      void operation
        .run(async () => {
          if (client.state.draftSessions[sessionRow.sessionId] !== "chat") await client.discardDraft("chat")
          const opening = client.open(sessionRow.sessionId, sessionRow.cwd)
          setCwd(sessionRow.cwd)
          setSelectedId(sessionRow.sessionId)
          void opening.catch(reportOpenError)
        })
        .catch(report)
    },
    [operation]
  )

  useEffect(() => {
    let disposed = false
    let stopSurface: (() => void) | undefined
    const win = getCurrentWebviewWindow()
    const close = win.onCloseRequested((event) => {
      event.preventDefault()
      void hide().catch(report)
    })
    const menu = events.menuNewChat(win).listen(newChat)
    const settings = events.menuOpenSettings(win).listen(() => void openSettingsWindow().catch(report))
    void (async () => {
      // A hidden window must accept presents even after the main host reloads or
      // the previous connection fails. Connect inside the request, once main is ready.
      stopSurface = await serveChatSurface((action) =>
        operation.run(async () => {
          switch (action.type) {
            case "present": {
              await ensureBackdrop()
              if (action.sessionId !== undefined && action.sessionId !== current.current.selectedId) {
                if (client.state.sessionWindows[action.sessionId] !== "chat")
                  throw new Error("The chat window conversation changed")
                const target = client.session(action.sessionId)
                await client.discardDraft("chat")
                void client.open(target.id, target.cwd).catch(reportOpenError)
                current.current = { selectedId: target.id, cwd: target.cwd }
                setCwd(target.cwd)
                setSelectedId(target.id)
              }
              surfaceRevision.current++
              if (action.transfer) await client.connect()
              else await reconnect()
              if (action.newChatFor !== undefined) {
                if (current.current.selectedId !== action.newChatFor)
                  throw new Error("The chat window conversation changed")
                const selected = current.current.selectedId
                const nextProjectId = newChatProjectId(client.state, "chat", selected, currentProjectId.current)
                const directory = newChatDirectory(current.current.cwd, client.state.projectContext, nextProjectId)
                await client.discardDraft("chat")
                current.current = { selectedId: null, cwd: directory }
                setCwd(directory)
                setProjectId(nextProjectId)
                setSelectedId(null)
                importDraft(DRAFT_SESSION_ID, null)
                setGeneration((value) => value + 1)
              }
              if (action.transfer) {
                const transfer = action.transfer
                if (transfer.sessionId !== null) {
                  if (transfer.cwd === null) throw new Error("A chat session must have a working directory")
                  await client.transferDraft(transfer.sessionId, "chat")
                  void client.open(transfer.sessionId, transfer.cwd).catch(reportOpenError)
                }
                if (transfer.sessionId === null) await client.discardDraft("chat")
                importDraft(transfer.sessionId ?? DRAFT_SESSION_ID, transfer.draft)
                current.current = { selectedId: transfer.sessionId, cwd: transfer.cwd }
                setCwd(transfer.cwd)
                setProjectId(
                  transfer.projectId ??
                    (transfer.sessionId === null
                      ? undefined
                      : (client.state.draftProjectIds[transfer.sessionId] ?? undefined))
                )
                setSelectedId(transfer.sessionId)
                setGeneration((value) => value + 1)
              }
              if (usePlatformAuth.getState().user !== null) await suspendVibemonForChat()
              setRestoreError(null)
              setContentMounted(true)
              await presentChatWindow()
              await publishChatWindowSurface(current.current.selectedId, true)
              if (usePlatformAuth.getState().user !== null)
                await registerVibemonSurface("chat", current.current.selectedId, true)
              return null
            }
            case "release": {
              if (current.current.selectedId !== action.sessionId) {
                if (client.state.sessionWindows[action.sessionId] !== "chat") return null
                const target = client.session(action.sessionId)
                const transfer = { sessionId: target.id, cwd: target.cwd, draft: await exportDraft(target.id) }
                await hide(false)
                return transfer
              }
              const transfer = await capture()
              await hide(false)
              surfaceRevision.current++
              current.current = { ...current.current, selectedId: null }
              await publishChatWindowSurface(null, false)
              // A handoff releases this surface; it must not prepare another draft.
              setContentMounted(false)
              setSelectedId(null)
              setGeneration((value) => value + 1)
              return transfer
            }
            default:
              throw new Error("Unsupported chat window action")
          }
        })
      )
      if (disposed) {
        stopSurface()
        return
      }
      setReady(true)
      // A visible webview reloads independently of the main window's presentation request.
      if (await win.isVisible()) await operation.run(reconnect)
      if (!disposed) await announceChatReady()
    })().catch((error) => {
      if (!disposed) report(error)
    })
    return () => {
      disposed = true
      stopSurface?.()
      void close.then((stop) => stop())
      void menu.then((stop) => stop())
      void settings.then((stop) => stop())
      client.disconnect()
    }
  }, [capture, ensureBackdrop, hide, newChat, operation, reconnect])

  useEffect(() => {
    if (!ready || !contentMounted) return
    const window = getCurrentWebviewWindow()
    let disposed = false
    const refresh = async () => {
      const revision = ++surfaceRevision.current
      const visible = (await window.isVisible()) && !(await window.isMinimized())
      if (disposed || revision !== surfaceRevision.current || current.current.selectedId !== selectedId) return
      await publishChatWindowSurface(current.current.selectedId, visible)
      if (usePlatformAuth.getState().user !== null)
        await registerVibemonSurface("chat", current.current.selectedId, visible)
    }
    void refresh().catch(report)
    const stop = Promise.all([
      window.onFocusChanged(() => void refresh().catch(report)),
      window.onResized(() => void refresh().catch(report))
    ])
    return () => {
      disposed = true
      void stop
        .then((listeners) => {
          for (const unlisten of listeners) unlisten()
        })
        .catch(report)
    }
  }, [selectedId, ready, contentMounted])

  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      // Dialogs and IME own Escape first; a plain Escape dismisses the window.
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]')
      ) {
        event.preventDefault()
        void hide().catch(report)
      }
    }
    window.addEventListener("keydown", keydown)
    return () => window.removeEventListener("keydown", keydown)
  }, [hide])

  const showDraft =
    selectedId === null || replacingDraft || draftSessions[selectedId] === "chat" || submittingDraftId === selectedId
  const contentKey = showDraft ? `draft-${generation}` : `${selectedId}-${generation}`

  return (
    <main
      data-chat-window-transparent={transparent ? "" : undefined}
      className={cn(
        "relative flex h-dvh flex-col overflow-hidden text-foreground",
        !nativeFrame && "border",
        !transparent && "bg-background"
      )}
      // Windows clips both the webview and Acrylic to a single system outline.
      style={nativeFrame ? undefined : { borderRadius: desktopDefaults.surfaceRadius }}
    >
      <WindowResizeEdges />
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-3" data-tauri-drag-region>
        <div ref={setHeaderTarget} className="flex min-w-0 flex-1 items-center gap-1" data-tauri-drag-region />
        <ChatWindowVibemonButton sessionId={selectedId} />
      </header>
      {ready &&
        (restoreError !== null ||
          connection === "disconnected" ||
          connection === "failed" ||
          (selectedId !== null && session === null && !replacingDraft)) && (
          <div className="flex items-center justify-between gap-2 px-4 py-2 text-sm" role="status">
            <span>{restoreError ?? t("connection.disconnected")}</span>
            <Button variant="outline" size="sm" onClick={() => void operation.run(reconnect).catch(report)}>
              {t("connection.reconnect")}
            </Button>
          </div>
        )}
      <div className="min-h-0 flex-1">
        <ErrorBoundary key={contentKey} scope="chat">
          <ChatOpenLocalLinkContext.Provider value={openFileLink}>
            {ready &&
              contentMounted &&
              (showDraft ? (
                <DraftChat
                  projectId={projectId}
                  owner="chat"
                  inputDisabled={busy}
                  headerTarget={headerTarget}
                  projectMenu={
                    <ChatProjectMenu
                      cwd={cwd}
                      projectId={projectId ?? null}
                      currentSessionId={selectedId}
                      onSelect={selectSession}
                      onNewChat={newChat}
                    />
                  }
                  onNewChat={newChat}
                  onNewProject={newProject}
                  onReturnToMain={returnToMain}
                  cwd={cwd}
                  onCwdChange={(directory, project) => {
                    setCwd(directory)
                    setProjectId(project)
                  }}
                  onCreated={setSelectedId}
                  onVoiceHandoff={voiceHandoff.accept}
                  onSendingChange={(id, sending) =>
                    setSubmittingDraftId((current) => (sending ? id : current === id ? null : current))
                  }
                  providerSnapshot={providers}
                />
              ) : session !== null ? (
                <ChatView
                  session={session}
                  inputDisabled={busy}
                  voiceResume={voiceHandoff.resume}
                  headerTarget={headerTarget}
                  projectMenu={
                    <ChatProjectMenu
                      cwd={session.cwd}
                      currentSessionId={session.id}
                      onSelect={selectSession}
                      onNewChat={newChat}
                    />
                  }
                  onNewChat={newChat}
                  onNewProject={newProject}
                  onReturnToMain={returnToMain}
                  onSelectSession={selectSession}
                  visible={ready && contentMounted}
                  acknowledgeRead={acknowledgeInMain}
                  onDeleted={deleted}
                />
              ) : null)}
          </ChatOpenLocalLinkContext.Provider>
        </ErrorBoundary>
      </div>
    </main>
  )
}
