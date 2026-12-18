import type * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable"
import {
  isAuthenticationRequired,
  isSelectOption,
  NATIVE_MODEL_GROUP,
  type PromptOptions
} from "@alwith/module-chat/client"
/**
 * U's composer: the shared desktop composer with U's dictation and realtime voice, image input,
 * workspace file references, enterprise model marks and prediction preference.
 */
import { type ComposerProps, ModelMenu, useComposer } from "@alwith/module-chat/conversation"
import { DesktopComposer } from "@alwith/module-chat/desktop"
import { useProviders } from "@alwith/module-chat/settings"
import { open as openFileDialog } from "@tauri-apps/plugin-dialog"
import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useStore } from "zustand"

import { observeVoiceTurn } from "@/core/voice-turn"
import { useImageAvailability } from "@/features/images/availability"
import { RealtimeVoiceButton } from "@/features/voice/realtime-voice-button"
import type { VoiceResume } from "@/features/voice/use-voice-handoff"
import { VoiceButton } from "@/features/voice/voice-button"
import { useWorkspace } from "@/features/workspace/context"
import { logBackgroundError } from "@/lib/background-errors"
import { client, useApp } from "@/lib/client"
import { codexFilePath } from "@/lib/path"
import { providersPort } from "@/lib/providers"

import { ImageModelSelect } from "./composer/image-model-select"
import { ImageInputTools } from "./composer/image-tools"
import { useInputMode } from "./composer/input-mode"
import { chatCatalog, chatModelMenu } from "./composer/model-catalog"
import { predictionPreference } from "./composer/prediction-preference"
import { recoveryModelGroups } from "./composer/recovery-models"

function RecoveryModelMenu({ session, disabled }: Pick<ComposerProps, "session" | "disabled">) {
  const { t } = useTranslation()
  const connected = useApp((state) => state.connection === "ready")
  const nativeModels = useApp((state) => state.nativeModels)
  const snapshot = useProviders(providersPort, (error) => logBackgroundError("model-recovery-catalog", error))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  const groups = recoveryModelGroups(snapshot)
  if (nativeModels.length)
    groups.unshift({
      groupId: NATIVE_MODEL_GROUP.id,
      name: NATIVE_MODEL_GROUP.name,
      options: nativeModels.map(({ id, label }) => ({ value: id, name: label ?? id }))
    })
  const options: acp.SessionConfigOption[] = [
    {
      configId: "model",
      category: "model",
      type: "select",
      name: t("chat.model.model"),
      currentValue: "",
      options: groups
    }
  ]
  async function selectModel(model: string) {
    if (pending.current || session.restoring || disabled) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      await client.resumeModel(session.id, model)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <div>
      <ModelMenu
        {...chatModelMenu}
        sessionId={session.id}
        options={options}
        disabled={disabled || busy || !connected || session.restoring || groups.length === 0}
        onModelChange={(model) => void selectModel(model)}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

async function pickChatFilePaths(): Promise<string[]> {
  return (await openFileDialog({ multiple: true })) ?? []
}

const desktopAttachmentPicker = { pickFilePaths: pickChatFilePaths }

function ComposerVoice({ voiceResume }: { voiceResume?: VoiceResume }) {
  const composer = useComposer()
  const { observeReceipts, session } = composer
  const [realtimeActive, setRealtimeActive] = useState(false)
  const observe = useCallback(
    (signal: AbortSignal) => {
      const observation = observeVoiceTurn(
        {
          read: () => client.store.getState().sessions[session.id],
          subscribe: (check) => client.store.subscribe(check)
        },
        signal
      )
      const release = observeReceipts({ accept: observation.accept, signal })
      void observation.completed.then(release, release)
      return observation
    },
    [observeReceipts, session.id]
  )
  const waitForTurn = useCallback((signal: AbortSignal) => observe(signal).completed, [observe])
  const resume =
    voiceResume === undefined
      ? undefined
      : (signal: AbortSignal): Promise<void> => {
          const observation = observe(signal)
          observation.accept(voiceResume.receipt)
          voiceResume.consume()
          return observation.completed
        }
  return (
    <>
      <VoiceButton
        draft={composer.draft}
        cwd={session.cwd}
        enabled={composer.ready && !realtimeActive && !composer.shellMode}
        cancelRef={composer.interruptRef}
        waitForTurn={waitForTurn}
        supportsHandsfree={composer.handsFree}
        resume={resume}
      />
      <RealtimeVoiceButton
        key={session.id}
        sessionId={session.id}
        enabled={composer.ready && !composer.shellMode}
        beforeStart={() => composer.interruptRef.current?.()}
        onActive={setRealtimeActive}
      />
    </>
  )
}

/** Files the workspace sends to the chat become mentions, as dropped files do. */
function WorkspaceFileReferences() {
  const composer = useComposer()
  const register = useWorkspace()?.registerFileReference
  const { t } = useTranslation()
  const sessionId = composer.session.id
  const { attachmentsReady, addMention, textareaRef } = composer
  useLayoutEffect(
    () =>
      register?.({
        sessionId,
        add: (path) => {
          if (!attachmentsReady) throw new Error(t("chat.input.dropUnavailable"))
          addMention(codexFilePath(path))
          textareaRef.current?.focus()
        }
      }),
    [register, sessionId, attachmentsReady, addMention, textareaRef, t]
  )
  return null
}

export type ChatSubmit = (
  prompt: acp.ContentBlock[],
  accept?: (receipt: string) => void,
  options?: PromptOptions
) => Promise<void>

export function ChatComposer({
  voiceResume,
  inputDisabled = false,
  ...props
}: Omit<ComposerProps, "actions" | "children" | "attachmentPolicy" | "onShellCommand" | "predictions" | "onSubmit"> & {
  voiceResume?: VoiceResume
  /** Draft changes protect input without disabling the window or pending request dialogs. */
  inputDisabled?: boolean
  onSubmit?: ChatSubmit
}) {
  const { t } = useTranslation()
  const inputMode = useInputMode()
  const imageMode = inputMode?.mode === "image"
  const availability = useImageAvailability(imageMode, inputMode?.selection)
  const predictions = useStore(predictionPreference, (state) => state.enabled)
  const modelUnavailable = useApp((state) => Boolean(state.modelRecovery[props.session.id]))
  const recovering = modelUnavailable && !isAuthenticationRequired(props.session.error?.error)
  const predictionUnavailable = props.session.configOptions.some(
    (option) =>
      isSelectOption(option) &&
      (((option.category === "model" || option.configId === "model") && option.currentValue.startsWith("gateway:")) ||
        (option.configId === "collaboration_mode" && option.currentValue === "plan"))
  )
  const submit: ComposerProps["onSubmit"] = imageMode
    ? async (prompt, accept) => {
        if (!availability.canGenerate) throw new Error(t("images.connectServices"))
        const options: PromptOptions = {
          meta: {
            alwith: {
              imageIntent: "generate",
              imageSelection: { ...inputMode.selection },
              imageAspectRatio: inputMode.aspect
            }
          }
        }
        if (props.onSubmit) await props.onSubmit(prompt, accept, options)
        else {
          const receipt = await client.prompt(props.session.id, prompt, options)
          accept?.(receipt)
        }
      }
    : props.onSubmit
  return (
    <DesktopComposer
      client={client}
      providers={providersPort}
      catalog={chatCatalog}
      shellCommands={!imageMode}
      imagesOnly={imageMode}
      allowDirectory
      {...desktopAttachmentPicker}
      {...props}
      disabled={
        inputDisabled || props.disabled || inputMode?.ready === false || (imageMode && !availability.canGenerate)
      }
      allowPendingInput={!inputDisabled && (imageMode || props.allowPendingInput)}
      agentControls={imageMode ? false : props.agentControls}
      onSubmit={submit}
      placeholder={imageMode ? t("chat.inputMode.placeholder") : props.placeholder}
      leadingTools={
        imageMode ? (
          <ImageInputTools
            value={inputMode.aspect}
            onChange={inputMode.setAspect}
            disabled={Boolean(inputDisabled || props.disabled || props.preparing || props.session.readOnly)}
          />
        ) : (
          props.leadingTools
        )
      }
      modelSelector={
        imageMode ? (
          <ImageModelSelect
            selection={inputMode.selection}
            onChange={inputMode.setSelection}
            disabled={
              !inputMode.draft || Boolean(inputDisabled || props.disabled || props.preparing || props.session.readOnly)
            }
          />
        ) : props.modelSelector === undefined && recovering && !props.session.attached && !props.session.readOnly ? (
          <RecoveryModelMenu
            key={props.session.id}
            session={props.session}
            disabled={inputDisabled || props.disabled}
          />
        ) : (
          props.modelSelector
        )
      }
      predictions={!imageMode && predictions && !predictionUnavailable}
      actions={<ComposerVoice voiceResume={voiceResume} />}
    >
      <WorkspaceFileReferences />
    </DesktopComposer>
  )
}
