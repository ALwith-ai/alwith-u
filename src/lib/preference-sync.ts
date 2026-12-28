// Preferences live in one store file shared by every window. A change made in one window
// (the settings window) is broadcast as `preferences:changed`; each window applies what
// concerns it (ALwith Desktop does the same through its store-changed events).
import { listen } from "@tauri-apps/api/event"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"

import { chatFontStore } from "@/features/appearance/chat-font"
import { chatWindowTransparency } from "@/features/chat-window/transparency-preference"
import { navigationSoundStore } from "@/features/chat/codex/navigation-sound-store"
import { predictionPreference } from "@/features/chat/composer/prediction-preference"
import i18n, { isLanguageCode } from "@/lib/i18n"
import { type PreferenceChange, PREFERENCES_CHANGED } from "@/lib/preferences"

import { setProjectAppPreference } from "./project-app-preference"

export function startPreferenceSync(): Promise<() => void> {
  return listen<PreferenceChange>(
    PREFERENCES_CHANGED,
    (event) =>
      void (async () => {
        // Broadcasts reach the sender too; it already applied the change itself.
        if (event.payload.window === getCurrentWebviewWindow().label) return
        const change = event.payload
        switch (change.key) {
          case "composerPredictions":
            if (typeof change.value !== "boolean") throw new Error("Invalid composer prediction preference")
            predictionPreference.setState({ enabled: change.value })
            return
          case "chatWindowTransparent":
            if (typeof change.value !== "boolean") throw new Error("Invalid chat window transparency preference")
            chatWindowTransparency.setState({ transparent: change.value })
            return
          case "externalEditor":
            if (change.value === null || typeof change.value === "string") setProjectAppPreference(change.value)
            return
          case "language": {
            const language = change.value
            if (typeof language === "string" && isLanguageCode(language)) await i18n.changeLanguage(language)
            return
          }
          case "navigationSoundMode":
            navigationSoundStore.setState({ soundMode: change.value as never })
            return
          case "navigationInstrument":
            navigationSoundStore.setState({ instrument: change.value as never })
            return
          case "chatFontFamily":
            chatFontStore.setState({ fontFamily: change.value as never })
            return
          case "chatFontSize":
            chatFontStore.setState({ fontSize: change.value as never })
            return
          default:
            return
        }
      })()
  )
}
