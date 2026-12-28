import type { ChatFontFamily } from "@alwith/module-chat/chat-font"
// Small per-user preferences. Codex owns every conversation; this file only
// remembers what the user was looking at and which language they chose.
import { invoke } from "@tauri-apps/api/core"
import { emit } from "@tauri-apps/api/event"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"

import type { NavigationInstrument, NavigationSoundMode } from "@/features/chat/codex/navigation-instruments"

import { setProjectAppPreference } from "./project-app-preference"
import { settingsStore, updateSettings } from "./settings-store"

export type Preferences = {
  composerPredictions?: boolean
  sidebarPinned: boolean
  /** The user's order of the main window's movable panes (chat, preview, browser). */
  paneOrder?: string[]
  chatWindowShortcut?: string
  /** The global shortcut that summons the launcher; empty when the user removed it. */
  launcherShortcut?: string
  /** The floating chat window shows the native backdrop instead of an opaque background. */
  chatWindowTransparent?: boolean
  lastProjectDirectory: string | null
  language: string | null
  /** Explicit model choices are independent for the main and floating chat slots. */
  modelSelections: { main: string | null; chat: string | null }
  /** Sounds the user-message navigation rail plays (ALwith Desktop's navigation melody). */
  navigationSoundMode: NavigationSoundMode
  navigationInstrument: NavigationInstrument
  /** The font and size of the conversation and the composer. */
  chatFontFamily: ChatFontFamily
  chatFontSize: number
  /** Bundle id (Windows: exe path) of the app "Open in …" last used for a project. */
  externalEditor: string | null
}

const preferenceKeys: Record<keyof Preferences, string> = {
  composerPredictions: "chat.composerPredictions",
  sidebarPinned: "appearance.sidebarPinned",
  paneOrder: "appearance.paneOrder",
  chatWindowShortcut: "chat.windowShortcut",
  launcherShortcut: "launcher.shortcut",
  chatWindowTransparent: "chat.windowTransparent",
  lastProjectDirectory: "general.lastProjectDirectory",
  language: "general.language",
  modelSelections: "chat.modelSelections",
  navigationSoundMode: "chat.navigationSoundMode",
  navigationInstrument: "chat.navigationInstrument",
  chatFontFamily: "chat.fontFamily",
  chatFontSize: "chat.fontSize",
  externalEditor: "general.externalEditor"
}

/** Read the snapshot already loaded by bootstrapSettings without opening a project. */
export function currentPreferences(): Preferences {
  return {
    composerPredictions: settingsStore.get<boolean>(preferenceKeys.composerPredictions) ?? true,
    sidebarPinned: settingsStore.get<boolean>(preferenceKeys.sidebarPinned) ?? false,
    paneOrder: settingsStore.get<string[]>(preferenceKeys.paneOrder) ?? [],
    chatWindowShortcut: settingsStore.get<string>(preferenceKeys.chatWindowShortcut) ?? "Alt+Space",
    launcherShortcut: settingsStore.get<string>(preferenceKeys.launcherShortcut) ?? "Alt+Shift+Space",
    chatWindowTransparent: settingsStore.get<boolean>(preferenceKeys.chatWindowTransparent) ?? true,
    lastProjectDirectory: settingsStore.get<string>(preferenceKeys.lastProjectDirectory) ?? null,
    language: settingsStore.get<string>(preferenceKeys.language) ?? null,
    modelSelections: settingsStore.get<Preferences["modelSelections"]>(preferenceKeys.modelSelections) ?? {
      main: null,
      chat: null
    },
    navigationSoundMode: settingsStore.get<NavigationSoundMode>(preferenceKeys.navigationSoundMode) ?? "scale",
    navigationInstrument:
      settingsStore.get<NavigationInstrument>(preferenceKeys.navigationInstrument) ?? "acoustic_grand_piano",
    chatFontFamily: settingsStore.get<ChatFontFamily>(preferenceKeys.chatFontFamily) ?? "system",
    chatFontSize: settingsStore.get<number>(preferenceKeys.chatFontSize) ?? 14,
    externalEditor: settingsStore.get<string>(preferenceKeys.externalEditor) ?? null
  }
}

export async function loadPreferences(): Promise<Preferences> {
  await settingsStore.read()
  const preferences = currentPreferences()
  const restoredDirectory = preferences.lastProjectDirectory
  if (restoredDirectory !== null) {
    try {
      await invoke<string>("draft_directory", { cwd: restoredDirectory })
    } catch (error: unknown) {
      // Only an unavailable saved directory resets startup to the default workspace.
      // Bridge and host failures must not erase a valid project preference.
      const message = error instanceof Error ? error.message : String(error)
      if (message !== `Project directory is unavailable: ${restoredDirectory}`) throw error
      await updateSettings({ [preferenceKeys.lastProjectDirectory]: null })
      preferences.lastProjectDirectory = null
    }
  }
  return preferences
}

/** Broadcast after every save so the other window follows (see `preference-sync.ts`). */
export const PREFERENCES_CHANGED = "preferences:changed"
export type PreferenceChange = { key: keyof Preferences; value: unknown; window: string }

export async function savePreference<K extends keyof Preferences>(key: K, value: Preferences[K]): Promise<void> {
  await updateSettings({ [preferenceKeys[key]]: value })
  if (key === "externalEditor") setProjectAppPreference(value as Preferences["externalEditor"])
  const change: PreferenceChange = { key, value, window: getCurrentWebviewWindow().label }
  await emit(PREFERENCES_CHANGED, change)
}
