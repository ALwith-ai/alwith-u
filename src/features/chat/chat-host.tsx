import { commands as chatCommands } from "@alwith/module-chat/commands"
import { type ConversationHost, ConversationProvider, type TimelineSlots } from "@alwith/module-chat/conversation"
import type { NavigationRailAudio, TimelineViewportProps } from "@alwith/module-chat/session-timeline"
import { commands as fsCommands, events as fsEvents } from "@alwith/module-fs/commands"
import { type ReactNode, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { useStore } from "zustand"

import { CodexFileIcon } from "@/components/icons/codex/file-icon"
import { useTheme } from "@/components/theme-provider"
import { usePlatformAuth } from "@/features/auth/store"
import { computerActionKey, privateComputerAction } from "@/features/computer/action-label"
import { skillIconSrc } from "@/features/plugins/skill-icon"
import { reportActionError } from "@/lib/background-errors"
import { chooseFolder } from "@/lib/choose-folder"
import { client, markRead } from "@/lib/client"
import { providersPort } from "@/lib/providers"
import { turnRetryNotice } from "@/lib/turn-retry"
import { windowFocus } from "@/lib/window-focus"
import { openSettingsWindow } from "@/lib/window-manager"

import { useChatActivityHost } from "./codex/activity-host"
import {
  installTimelineUserMessageNavigationAudioUnlock,
  playTimelineUserMessageNavigationSequence,
  preloadTimelineUserMessageNavigationInstrument
} from "./codex/navigation-audio"
import { navigationSoundStore } from "./codex/navigation-sound-store"
import { TimelineViewport } from "./codex/timeline-viewport"

function reportError(error: unknown) {
  reportActionError("chat/action", error)
}

/** Records of undone edits are the workspace's own, so another window's undo is a change to read again. */
const watchFilePatches: NonNullable<ConversationHost["watchFilePatches"]> = (listener) =>
  fsEvents.workspaceChange.listen(({ payload }) => {
    if (payload.subscriptionIds === null) listener()
  })

const toRuntime: NonNullable<ConversationHost["acknowledgeRead"]> = (sessionId, version) => markRead(sessionId, version)

/**
 * U's host for the package conversation: activity host, theme, tool labels, files and errors.
 * `acknowledgeRead` is how this window tells Runtime a finished answer was seen; a hidden or
 * background window never does.
 */
export function useChatHost(
  sessionId?: string,
  acknowledgeRead: NonNullable<ConversationHost["acknowledgeRead"]> = toRuntime,
  recoveringModel = false
): ConversationHost {
  const activity = useChatActivityHost(sessionId)
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const account = usePlatformAuth((state) => state.user)
  return useMemo(
    () => ({
      ...activity,
      t: (key, values) =>
        recoveringModel && key === "model.selectModel" ? t("chat.model.switchModel") : activity.t(key, values),
      providers: providersPort,
      theme: resolvedTheme,
      capacityRetryMode: "manual" as const,
      turnRetryNotice,
      skillIcon: skillIconSrc,
      // Computer-use tools are private actions; show what they did, not the tool name.
      toolBlock: (block) => {
        const action = privateComputerAction(block.name) ?? privateComputerAction(block.title)
        return action
          ? {
              ...block,
              kind: "other" as const,
              title: t(computerActionKey(action))
            }
          : block
      },
      saveFile: async (name, data) => {
        await chatCommands.saveFile(name, data)
      },
      FileIcon: CodexFileIcon,
      filePatchOperation: ({ root, operationId, patches, reverse }) =>
        fsCommands.workspacePatchOperation(root, operationId, patches, reverse),
      watchFilePatches,
      acknowledgeRead,
      windowFocus,
      reportError,
      ...(account ? { user: { name: account.nickname || account.login_email, avatar: account.avatar ?? null } } : {}),
      openSettings: openSettingsWindow,
      chooseFolder,
      writeTextAttachment: (name, text) => chatCommands.writeTextAttachment(name, text)
    }),
    [activity, resolvedTheme, t, acknowledgeRead, account, recoveringModel]
  )
}

/** Package conversation parts outside a conversation view (the draft surface, global requests). */
export function ChatHostProvider({ children, recoveringModel }: { children: ReactNode; recoveringModel?: boolean }) {
  const host = useChatHost(undefined, undefined, recoveringModel)
  return (
    <ConversationProvider host={host} client={client}>
      {children}
    </ConversationProvider>
  )
}

function useNavigationAudio(): NavigationRailAudio {
  const instrument = useStore(navigationSoundStore, (state) => state.instrument)
  const soundMode = useStore(navigationSoundStore, (state) => state.soundMode)
  return useMemo(
    () => ({
      // With sounds off, never create an audio context, not even on a user gesture.
      installUnlock: soundMode === "none" ? () => () => {} : installTimelineUserMessageNavigationAudioUnlock,
      preload: () => {
        if (soundMode !== "none") preloadTimelineUserMessageNavigationInstrument(instrument)
      },
      playSequence: (from, to, tokens) =>
        playTimelineUserMessageNavigationSequence(from, to, tokens, instrument, soundMode)
    }),
    [instrument, soundMode]
  )
}

/** U's timeline slots: the Pane scroller and navigation sounds. */
export function useTimelineSlots(sessionId?: string): TimelineSlots {
  const audio = useNavigationAudio()
  const Viewport = useMemo(
    () => (props: TimelineViewportProps) => <TimelineViewport {...props} sessionId={sessionId} />,
    [sessionId]
  )
  return useMemo(
    () => ({
      navigation: { audio },
      Viewport
    }),
    [audio, Viewport]
  )
}
