// A draft owns a real ACP session before the first send, as in Desktop.
import type * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable"
import {
  addPrompt,
  createSession,
  type DraftOwner,
  isAuthenticationRequired,
  isModelSelectionRequired,
  type PromptOptions,
  type Session
} from "@alwith/module-chat/client"
import {
  ConversationBody,
  DraftProjectPicker,
  drafts,
  importDraft,
  ModelMenu,
  SessionActions
} from "@alwith/module-chat/conversation"
import { sessionNavigationStore } from "@alwith/module-chat/session-list"
import { invoke } from "@tauri-apps/api/core"
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"

import { Pane } from "@/components/alwith-ui/pane"
import { dispatchCollection, reportCollection } from "@/features/collection/collections"
import { sessionListClient } from "@/features/sessions/session-list-client"
import { adoptConversationTerminals } from "@/features/terminal/view-preferences"
import { errorMessage, reportActionError } from "@/lib/background-errors"
import { client, useApp, useSession } from "@/lib/client"
import { applyProvidersWhenIdle, type ProviderSnapshot } from "@/lib/providers"
import { text } from "@/lib/text"

import { ChatActionsMenu } from "./chat-actions-menu"
import { ChatHeader } from "./chat-header"
import { ChatHostProvider, useTimelineSlots } from "./chat-host"
import { ChatWelcome } from "./chat-welcome"
import { ChatComposer } from "./composer"
import { MainInputModeSwitch, useInputMode } from "./composer/input-mode"
import { chatModelMenu, RecoveryModelPicker } from "./composer/model-catalog"
import { recoveryModelGroups } from "./composer/recovery-models"
import { FilePreviewModal } from "./dialogs/file-preview-modal"
import { ChatDirectoryContext } from "./file-actions"
import { type FolderChatTarget, sameChatDirectory, saveChatFolder } from "./folder-chat"
import { useImageDraft } from "./image-draft"
import { configureModels, ModelSwitchNotice, type SessionIssue, SessionNotice } from "./session-notice"

export const DRAFT_SESSION_ID = "draft"

/** The project list scrolls in U's own pane. */
function ProjectScroll({ children }: { children: ReactNode }) {
  return (
    <Pane className="flex-none [&>[data-slot=scroll-area-scrollbar]]:-me-1" viewportClassName="max-h-64 pe-0">
      {children}
    </Pane>
  )
}

export function DraftChat({
  owner,
  onReconnect,
  inputDisabled = false,
  cwd,
  projectId: requestedProjectId,
  onCwdChange,
  onCreated,
  folder,
  collectionId,
  onSendingChange,
  onVoiceHandoff,
  providerSnapshot,
  onOpenWindow,
  onReturnToMain,
  headerTarget,
  projectMenu,
  onNewChat,
  onNewProject
}: {
  owner: DraftOwner
  onReconnect?: () => Promise<void>
  inputDisabled?: boolean
  cwd: string | null
  projectId?: string
  onCwdChange: (cwd: string | null, projectId?: string) => void
  /** Bind the precreated session to this surface without materializing a history entry. */
  onCreated: (sessionId: string) => void
  folder?: FolderChatTarget
  collectionId?: string
  /** Keep the submitting composer mounted for receipt handling and draft recovery. */
  onSendingChange: (sessionId: string, sending: boolean) => void
  onVoiceHandoff?: (sessionId: string, receipt: string) => void
  providerSnapshot: ProviderSnapshot | null
  onOpenWindow?: () => void
  onReturnToMain?: () => void
  headerTarget?: HTMLElement | null
  projectMenu?: ReactNode
  onNewChat: () => void
  onNewProject?: () => void
}) {
  const { t } = useTranslation()
  const timeline = useTimelineSlots()
  const inputMode = useInputMode()
  const navigation = sessionNavigationStore(sessionListClient)
  const sortBy = useSyncExternalStore(navigation.subscribe, () => navigation.get().sortBy)
  const connection = useApp((state) => state.connection)
  const [id, setId] = useState<string | null>(
    () => Object.keys(client.state.draftSessions).find((key) => client.state.draftSessions[key] === owner) ?? null
  )
  const session = useSession(id)
  const ownedDraft = useApp((state) => id !== null && state.draftSessions[id] === owner)
  const inheritedProjectId = useApp((state) => (id === null ? undefined : state.draftProjectIds[id]))
  const quickChat =
    cwd === null || (requestedProjectId === undefined && inheritedProjectId === null && session?.cwd === cwd)
  const projectId =
    cwd === null
      ? undefined
      : (requestedProjectId ?? (session?.cwd === cwd ? (inheritedProjectId ?? undefined) : undefined))
  // Local input exists before ACP does; this detached view never enters the client store.
  const pendingComposer = useMemo(() => createSession(DRAFT_SESSION_ID, cwd ?? ""), [cwd])
  const [submittingImageId, setSubmittingImageId] = useState<string | null>(null)
  const imageSession = useSession(submittingImageId)
  const [pendingImagePrompt, setPendingImagePrompt] = useState<{
    cwd: string | null
    requestedProjectId: string | undefined
    session: Session
  } | null>(null)
  const submittedSession = imageSession ?? session
  const conversation =
    submittedSession && submittedSession.items.length > 0
      ? submittedSession
      : pendingImagePrompt !== null &&
          pendingImagePrompt.requestedProjectId === requestedProjectId &&
          (pendingImagePrompt.cwd === null || pendingImagePrompt.cwd === cwd)
        ? pendingImagePrompt.session
        : null
  const [preparing, setPreparing] = useState(true)
  const imageSource = owner === "main" && ownedDraft && session?.attached ? session : null
  const prepareImageDraft = useImageDraft(
    imageSource,
    quickChat,
    projectId,
    inputMode?.mode === "image" && !preparing && !inputDisabled
  )
  const [lastSession, setLastSession] = useState(session)
  if (session !== null && session !== lastSession) setLastSession(session)
  // The owner can retire the previous draft before its replacement reply reaches this window.
  // Keep its controls mounted during that handoff; readiness still follows the live session.
  const displayedSession = session ?? (preparing && lastSession?.id === id ? lastSession : null)
  const [attempt, setAttempt] = useState(0)
  const connectionError = useApp((state) => state.connectionError)
  const nativeModels = useApp((state) => state.nativeModels)
  const [error, setError] = useState<unknown>(null)
  const [selection, setSelection] = useState<
    { source: "composer"; id: string; sessionId: string } | { source: "recovery"; id: string; name: string } | null
  >(null)
  const model = selection?.id ?? null
  const switchSource = selection?.source === "composer" ? selection.sessionId : null
  const callbacks = useRef({ onCwdChange, onCreated })
  callbacks.current = { onCwdChange, onCreated }
  const currentId = useRef(id)
  currentId.current = id
  const mounted = useRef(false)
  const preparation = useRef<Promise<string | null> | null>(null)
  const context = useRef({ owner, cwd, projectId, inputDisabled })
  context.current = { owner, cwd, projectId, inputDisabled }
  const adoptDraft = useCallback((next: string) => {
    const previous = currentId.current
    if (previous !== next) {
      const input = drafts.get(previous ?? DRAFT_SESSION_ID)
      if (input) importDraft(next, input)
      // The placeholder is consumed once a real session owns its input.
      if (previous === null) importDraft(DRAFT_SESSION_ID, null)
    }
    // Every committed replacement carries the input forward, even when a newer
    // directory request is pending. A later failure must leave a usable session.
    currentId.current = next
    if (!mounted.current) return
    setId(next)
    callbacks.current.onCreated(next)
  }, [])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const providerRevision = providerSnapshot?.revision

  useEffect(() => {
    // Provider revisions invalidate preparation.
    void attempt
    void providerRevision
    void providerSnapshot?.status
    let active = true
    setPreparing(true)
    setError((previous: unknown) => (model !== null && isAuthenticationRequired(previous) ? previous : null))
    const pending = (async (): Promise<string | null> => {
      await client.connect()
      const directory = quickChat
        ? (await client.refreshProjectContext(true)).chatDirectory
        : await invoke<string>("draft_directory", { cwd })
      await applyProvidersWhenIdle()
      if (!active) return null
      const current = currentId.current
      // Normalizing the default directory may rerun this effect after the first
      // prompt has materialized its session. Keep that conversation selected.
      if (current !== null && client.state.sessions[current]?.cwd === directory && !client.state.draftSessions[current])
        return current
      let next: string
      try {
        next = await client.prepareDraft(
          owner,
          quickChat ? undefined : directory,
          model === "" ? null : model,
          model === "",
          "chat",
          projectId
        )
      } catch (failure) {
        if (!active || owner !== "main" || switchSource === null || currentId.current !== switchSource) throw failure
        const state = client.state
        const original = state.sessions[switchSource]
        if (
          state.connection !== "ready" ||
          state.draftSessions[switchSource] !== owner ||
          !original?.attached ||
          original.restoring ||
          original.readOnly ||
          state.modelRecovery[switchSource] ||
          original.cwd !== directory ||
          (state.draftProjectIds[switchSource] ?? null) !== (projectId ?? null)
        )
          throw failure

        // A rejected replacement leaves the original draft available for submission.
        setSelection(null)
        reportActionError("chat/model-switch", failure)
        return switchSource
      }
      adoptDraft(next)
      if (!mounted.current) return next
      if (active && cwd !== null && cwd !== directory) callbacks.current.onCwdChange(directory, projectId)
      if (active && model !== null) setSelection(null)
      return next
    })()
    preparation.current = pending
    void pending.then(
      () => {
        if (active) {
          setError(null)
          setPreparing(false)
        }
      },
      (failure: unknown) => {
        if (active) {
          setError(failure)
          setPreparing(false)
        }
      }
    )
    // Cleanup does not close the session: remounts and handoffs are not abandonment.
    return () => {
      active = false
    }
  }, [
    owner,
    cwd,
    projectId,
    quickChat,
    providerRevision,
    providerSnapshot?.status,
    model,
    switchSource,
    adoptDraft,
    attempt
  ])

  const assertCurrentDraft = () => {
    if (
      !mounted.current ||
      context.current.owner !== owner ||
      context.current.projectId !== projectId ||
      (cwd !== null && context.current.cwd !== cwd)
    )
      throw new Error("The draft changed before the message was sent")
  }

  const prepareTarget = async (mode: "chat" | "image"): Promise<{ target: string; source: string }> => {
    // Follow preparation retries, but never send into a different project or abandoned surface.
    for (;;) {
      const pending = preparation.current
      if (pending === null) throw new Error("The draft session has not started preparing")
      let target: string | null
      try {
        target = await pending
      } catch (failure) {
        if (mounted.current && pending !== preparation.current) continue
        throw failure
      }
      assertCurrentDraft()
      if (pending !== preparation.current) continue
      if (target === null) throw new Error("The draft session preparation was cancelled")
      if (mode === "chat") return { target, source: target }
      const chat = client.session(target)
      const image = await prepareImageDraft(chat, quickChat, projectId)
      assertCurrentDraft()
      if (pending !== preparation.current || client.state.sessions[target]?.configOptions !== chat.configOptions)
        continue
      if (!client.state.drafts[image] || client.state.draftSessions[target] !== owner)
        throw new Error("The image draft changed before the message was sent")
      return { target: image, source: target }
    }
  }

  const send = async (
    prompt: acp.ContentBlock[],
    accept?: (receipt: string) => void,
    options?: PromptOptions
  ): Promise<void> => {
    const mode = inputMode?.mode ?? "chat"
    // Only the rendered timeline sees this echo. The client takes over once it dispatches the prompt.
    if (mode === "image")
      setPendingImagePrompt({
        cwd,
        requestedProjectId,
        session: addPrompt({ ...pendingComposer, cwd: session?.cwd ?? pendingComposer.cwd }, options?.display ?? prompt)
      })
    let submission: Awaited<ReturnType<typeof prepareTarget>> | null = null
    try {
      submission = await prepareTarget(mode)
      const { target } = submission
      if (mode === "image") setSubmittingImageId(target)
      onSendingChange(target, true)
      const context =
        folder && !sameChatDirectory(folder.cwd, folder.path)
          ? { ...options, meta: { ...options?.meta, workspaceFolder: folder.path } }
          : options
      const receipt = await (context === undefined
        ? client.prompt(target, prompt)
        : client.prompt(target, prompt, context))
      accept?.(receipt)
      await Promise.all([folder && saveChatFolder(target, folder), inputMode?.saveForSession(target)])
      if (collectionId !== undefined)
        reportCollection(dispatchCollection({ type: "add", collectionId, sessionId: target }))
    } finally {
      if (submission !== null) {
        const { target, source } = submission
        const submittedImage = client.state.sessions[target]
        // A dispatched request can materialize its session even when acceptance fails.
        if (target !== source && submittedImage && !client.state.drafts[target]) {
          if (mounted.current && currentId.current === source) {
            if (submittedImage.attached)
              void client
                .open(target, submittedImage.cwd, owner)
                .catch((error: unknown) => reportActionError("chat/image-draft/open", error))
            adoptDraft(target)
          }
          if (client.state.draftSessions[source] === owner)
            void adoptConversationTerminals(source, target)
              .then(async () => {
                if (client.state.draftSessions[source] === owner) await client.delete(source)
              })
              .catch((error: unknown) => reportActionError("chat/image-draft/retire", error))
        }
        onSendingChange(target, false)
      }
      if (mode === "image") {
        setSubmittingImageId(null)
        setPendingImagePrompt(null)
      }
    }
  }
  const picker = (
    <DraftProjectPicker
      changeProjectLabel={t("chat.changeProject")}
      cwd={cwd !== null && error !== null && session !== null ? session.cwd : cwd}
      sortBy={sortBy}
      projectId={projectId}
      onChange={(directory, projectId) => {
        if (!context.current.inputDisabled) onCwdChange(directory, projectId)
      }}
      disabled={inputDisabled}
      preparing={preparing}
      Scroll={ProjectScroll}
    />
  )
  const auth = isAuthenticationRequired(error)
  const modelError = Boolean(
    onReconnect && (isModelSelectionRequired(error) || (error !== null && model !== null && !auth))
  )
  const recoveryGroups =
    auth || modelError ? recoveryModelGroups(providerSnapshot, modelError ? nativeModels : []) : null
  let statusMessage: string | null = null
  if (!onReconnect && recoveryGroups?.length === 0) {
    statusMessage = t("chat.model.signInOrConfigure")
  } else if (!onReconnect && recoveryGroups === null && !preparing) {
    if (error !== null) statusMessage = text(error)
    else if (connection !== "ready") statusMessage = t("connection.disconnected")
  }
  const selectModel = (next: NonNullable<typeof selection>) => {
    if (next.id === model) setAttempt((previous) => previous + 1)
    setPreparing(true)
    setSelection(next)
  }
  const recoveryMenu = recoveryGroups ? (
    <RecoveryModelPicker
      sessionId={session?.id ?? DRAFT_SESSION_ID}
      groups={recoveryGroups}
      disabled={Boolean(inputDisabled || preparing || connection !== "ready")}
      currentValue={onReconnect ? "" : (model ?? "")}
      onSelect={(id, name) => selectModel({ source: "recovery", id, name })}
    />
  ) : null
  let issue: SessionIssue | null = null
  if (onReconnect) {
    if (connection === "failed" || connection === "disconnected") {
      issue = {
        title: t(connection === "failed" ? "connection.failed" : "connection.disconnected"),
        description: t("chat.recovery.reconnect"),
        detail: connectionError,
        label: t("connection.reconnect"),
        run: async () => {
          await onReconnect()
          if (mounted.current && client.state.connection === "ready") setAttempt((value) => value + 1)
        }
      }
    } else if (!preparing && error !== null) {
      if (auth || modelError) {
        issue = {
          title: t(auth ? "chat.recovery.auth" : model !== null ? "chat.recovery.switch" : "chat.recovery.model"),
          description: t(auth ? "chat.model.signInOrConfigure" : "chat.recovery.modelHint"),
          detail: auth ? null : errorMessage(error),
          alternative: connection === "ready" && recoveryGroups?.length ? recoveryMenu : null,
          label: t("chat.recovery.settings"),
          run: configureModels
        }
      } else {
        issue = {
          title: t("chat.recovery.create"),
          description: t("chat.recovery.createHint"),
          detail: errorMessage(error),
          label: t("actions.retry"),
          run: () => setAttempt((value) => value + 1)
        }
      }
    }
  }
  return (
    <ChatHostProvider recoveringModel={Boolean(onReconnect && recoveryGroups)}>
      <div data-chat-drop-zone className="flex h-full min-h-0 flex-col">
        <ChatHeader target={headerTarget} title={t("sidebar.newChat")} project={projectMenu}>
          <ChatActionsMenu
            surface={headerTarget === undefined ? "main" : "floating"}
            onOpenWindow={session && !preparing && inputMode?.mode !== "image" ? onOpenWindow : undefined}
            onReturnToMain={preparing ? undefined : onReturnToMain}
            cwd={cwd}
            onNewChat={onNewChat}
            onNewProject={onNewProject}
          />
        </ChatHeader>
        {owner === "main" && conversation === null && <MainInputModeSwitch />}
        {conversation ? (
          <ChatDirectoryContext value={conversation.cwd}>
            <ConversationBody session={conversation} timeline={timeline} />
          </ChatDirectoryContext>
        ) : (
          <ChatWelcome cwd={cwd} />
        )}
        {statusMessage !== null && (
          <div className="mx-auto w-full max-w-3xl px-6 py-2 text-sm" role="status">
            {statusMessage}
          </div>
        )}
        {id !== null && <SessionActions sessionId={id} />}
        {onReconnect && preparing && selection?.source === "recovery" ? (
          <ModelSwitchNotice model={selection.name} />
        ) : issue ? (
          <SessionNotice key={issue.title} issue={issue} disabled={inputDisabled} />
        ) : (
          <ChatComposer
            inputDisabled={inputDisabled}
            inputHeader={picker}
            session={displayedSession ?? pendingComposer}
            allowPendingInput
            preparing={preparing}
            modelSelector={
              recoveryGroups !== null ? (
                recoveryMenu
              ) : displayedSession ? (
                <ModelMenu
                  {...chatModelMenu}
                  sessionId={displayedSession.id}
                  options={displayedSession.configOptions}
                  disabled={
                    inputDisabled ||
                    preparing ||
                    session === null ||
                    error !== null ||
                    connection !== "ready" ||
                    !session.attached ||
                    session.restoring ||
                    session.readOnly
                  }
                  onModelChange={(id) => selectModel({ source: "composer", id, sessionId: displayedSession.id })}
                />
              ) : undefined
            }
            disabled={inputDisabled || session === null || preparing || error !== null || connection !== "ready"}
            onSubmit={send}
            onHandOff={onVoiceHandoff}
          />
        )}
        <FilePreviewModal />
      </div>
    </ChatHostProvider>
  )
}
