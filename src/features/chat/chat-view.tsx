import { isAuthenticationRequired, type Session, type SessionSummary } from "@alwith/module-chat/client"
import { CollectionPicker } from "@alwith/module-chat/collections"
import { type ConversationHost, ConversationView } from "@alwith/module-chat/conversation"
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { CollectionsProvider } from "@/features/collection/collections"
import { SessionPreview } from "@/features/computer/session-preview"
import { prepareImageEdit } from "@/features/images/prepare-edit"
import { useCanvasPaneVisible } from "@/features/layout/use-canvas-pane-visible"
import type { VoiceResume } from "@/features/voice/use-voice-handoff"
import { reportActionError } from "@/lib/background-errors"
import { client, useApp } from "@/lib/client"

import { ChatActionsMenu } from "./chat-actions-menu"
import { ChatHeader } from "./chat-header"
import { useChatHost, useTimelineSlots } from "./chat-host"
import { ChatWelcome } from "./chat-welcome"
import { ChatComposer, type ModelSwitch, RecoveryModelMenu } from "./composer"
import { useInputMode } from "./composer/input-mode"
import { ChatSearch } from "./dialogs/chat-search"
import { FilePreviewModal } from "./dialogs/file-preview-modal"
import { ImageLightbox } from "./dialogs/image-lightbox"
import { ChatDirectoryContext, ChatOpenSessionContext } from "./file-actions"
import { configureModels, ModelSwitchNotice, type SessionIssue, SessionNotice } from "./session-notice"

type ChatViewProps = {
  onReconnect?: () => Promise<void>
  restoreError?: string | null
  session: Session
  inputDisabled?: boolean
  voiceResume?: VoiceResume
  onSelectSession?: (sessionRow: SessionSummary) => void
  onOpenWindow?: () => void
  onReturnToMain?: () => void
  headerTarget?: HTMLElement | null
  projectMenu?: ReactNode
  onNewChat: () => void
  onNewProject?: () => void
  onDeleted: (sessionId: string) => void
  /** Whether this surface is showing the conversation; a finished answer is read only then. Default: shown. */
  visible?: boolean
  /** How this window acknowledges a read. Default: straight to Runtime. */
  acknowledgeRead?: ConversationHost["acknowledgeRead"]
}

// Keep the shared provider's automatic retry and fork action mounted.
function ProviderSettingsAction({ rootRef }: { rootRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation()
  const [actions, setActions] = useState<Element | null>(null)
  useEffect(() => {
    setActions(rootRef.current?.querySelector("[data-readonly-actions]") ?? null)
  }, [rootRef])
  return (
    actions &&
    createPortal(
      <Button
        size="sm"
        variant="outline"
        onClick={() => void configureModels().catch((error) => reportActionError("chat/provider-settings", error))}
      >
        {t("chat.recovery.settings")}
      </Button>,
      actions
    )
  )
}

function Conversation({
  session,
  onReconnect,
  restoreError,
  inputDisabled,
  voiceResume,
  onOpenWindow,
  onReturnToMain,
  headerTarget,
  projectMenu,
  onNewChat,
  onNewProject,
  onDeleted,
  onSelectSession,
  visible = true,
  acknowledgeRead,
  rootRef
}: ChatViewProps & { rootRef: RefObject<HTMLDivElement | null> }) {
  const { t } = useTranslation()
  const inputMode = useInputMode()
  const timeline = useTimelineSlots(session.readOnly ? undefined : session.id)
  const onPage = useCanvasPaneVisible("chat")
  const connection = useApp((state) => state.connection)
  const connectionError = useApp((state) => state.connectionError)
  const modelRecovery = useApp((state) => state.modelRecovery[session.id])
  const block = useApp((state) => state.providerBlocks?.[session.id])
  // The menu unmounts while replay runs. Keep the pending selection on the conversation.
  const [modelSwitch, setModelSwitch] = useState<ModelSwitch | null>(null)
  if (!modelRecovery && modelSwitch?.status === "failed") setModelSwitch(null)
  const switchError = modelSwitch?.status === "failed" ? modelSwitch.message : null
  const offline = connection === "failed" || connection === "disconnected"
  const locked = Boolean(onReconnect && (session.readOnly || (block && !session.attached)))
  const providerLocked = locked && Boolean(block)
  const auth = isAuthenticationRequired(session.error?.error)
  const chooseModel = Boolean(onReconnect && modelRecovery && !auth && !locked && !offline)
  // On remount, the client can still be replaying or awaiting model confirmation.
  const awaitingModel = chooseModel && (session.restoring || session.attached || connection !== "ready")
  const host = useChatHost(session.id, acknowledgeRead, chooseModel)
  const conversationHost = useMemo<ConversationHost>(
    () =>
      providerLocked
        ? {
            ...host,
            t: (key, values) => {
              if (key === "conversation.readOnlyProviderTitle") return t("chat.recovery.provider")
              if (key === "conversation.readOnlyProviderDescription") return t("chat.recovery.providerHint")
              return host.t(key, values)
            }
          }
        : host,
    [host, providerLocked, t]
  )
  const detached = !session.attached && !session.restoring
  const reopen = () => client.open(session.id, session.cwd)
  let issue: SessionIssue | null = null
  if (onReconnect) {
    if (offline) {
      issue = {
        title: t(connection === "failed" ? "connection.failed" : "connection.disconnected"),
        description: t("chat.recovery.reconnect"),
        detail: connectionError,
        label: t("connection.reconnect"),
        run: onReconnect
      }
    } else if (!locked && detached && connection === "ready") {
      if (auth) {
        issue = {
          title: t("chat.recovery.auth"),
          description: t("chat.model.signInOrConfigure"),
          label: t("chat.recovery.settings"),
          run: configureModels
        }
      } else if (chooseModel) {
        issue = {
          title: t(switchError ? "chat.recovery.switch" : "chat.recovery.model"),
          description: t("chat.recovery.modelHint"),
          detail: switchError ?? session.error?.error?.message,
          label: t("chat.recovery.settings"),
          run: configureModels,
          alternative: <RecoveryModelMenu session={session} disabled={inputDisabled} report={setModelSwitch} />
        }
      } else {
        issue = {
          title: t(restoreError ? "chat.recovery.restore" : "chat.stopped"),
          description: t("chat.recovery.reopenHint"),
          detail: restoreError,
          label: t(restoreError ? "actions.retry" : "chat.recovery.reopen"),
          run: reopen
        }
      }
    }
  }
  return (
    <ConversationView
      session={session}
      visible={visible && onPage}
      onSelectSession={onSelectSession}
      client={client}
      host={conversationHost}
      rootRef={rootRef}
      timeline={timeline}
      header={
        <ChatHeader
          target={headerTarget}
          title={session.title ?? (session.items.length === 0 ? t("sidebar.newChat") : t("sidebar.untitled"))}
          project={projectMenu}
        >
          <CollectionsProvider>
            <CollectionPicker
              sessionId={session.id}
              favorite
              hoverBackground="control"
              className="transition-colors duration-150 ease-out hover:bg-foreground/8 aria-expanded:bg-foreground/8 dark:hover:bg-foreground/8"
            />
          </CollectionsProvider>
          <ChatActionsMenu
            surface={headerTarget === undefined ? "main" : "floating"}
            onOpenWindow={inputMode?.mode === "image" ? undefined : onOpenWindow}
            onReturnToMain={onReturnToMain}
            session={session}
            cwd={session.cwd}
            onNewChat={onNewChat}
            onNewProject={onNewProject}
            onDeleted={onDeleted}
          />
        </ChatHeader>
      }
      overlay={
        <>
          <div
            className="pointer-events-none absolute top-2 right-2 z-20 w-72 max-w-[calc(100%-16px)] [&>*]:pointer-events-auto"
            data-computer-preview-overlay
          >
            <SessionPreview key={session.id} sessionId={session.id} />
          </div>
          <ChatSearch rootRef={rootRef} sessionId={session.id} />
        </>
      }
      recovery={
        modelSwitch?.status === "pending" || awaitingModel ? (
          <ModelSwitchNotice model={modelSwitch?.status === "pending" ? modelSwitch.name : undefined} />
        ) : (
          issue && <SessionNotice key={issue.title} issue={issue} disabled={inputDisabled} />
        )
      }
      composer={
        <ChatComposer
          session={session}
          voiceResume={voiceResume}
          inputDisabled={inputDisabled}
          allowPendingInput={session.restoring || session.attached}
        />
      }
      welcome={<ChatWelcome cwd={session.cwd} />}
    >
      {providerLocked && !offline && <ProviderSettingsAction rootRef={rootRef} />}
      <FilePreviewModal />
      <ImageLightbox
        sessionId={session.id}
        onSend={async (prompt) => {
          const current = client.state.sessions[session.id]
          if (
            client.state.connection !== "ready" ||
            !current?.attached ||
            current.restoring ||
            current.readOnly ||
            inputDisabled ||
            inputMode?.ready === false
          ) {
            throw new Error(t("chat.image.edit.notReady"))
          }
          const selection = inputMode?.mode === "image" ? { ...inputMode.selection } : null
          const meta = {
            alwith: {
              imageIntent: selection ? "edit" : null,
              ...(selection ? { imageSelection: selection } : {})
            }
          }
          const prepared = await prepareImageEdit(prompt, session.id, selection?.model ?? null, meta)
          await client.prompt(session.id, prepared, { meta })
        }}
      />
    </ConversationView>
  )
}

export function ChatView(props: ChatViewProps) {
  const { session, onSelectSession } = props
  const rootRef = useRef<HTMLDivElement>(null)
  // A subagent's session lives in the same Codex home; it opens like any session of this project.
  const openSession = useCallback(
    (sessionId: string, title: string): void =>
      onSelectSession?.({ sessionId, cwd: session.cwd, title, updatedAt: null, archived: false }),
    [onSelectSession, session.cwd]
  )
  return (
    <ChatOpenSessionContext value={openSession}>
      {/* Relative links and image paths resolve against the session's directory. */}
      <ChatDirectoryContext value={session.cwd}>
        <Conversation {...props} rootRef={rootRef} />
      </ChatDirectoryContext>
    </ChatOpenSessionContext>
  )
}
