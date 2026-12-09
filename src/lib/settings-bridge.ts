// The settings window's side of the chat module's account bridge: the main window serves its
// agent connection over window events, and this window reads the account and asks for sign-in,
// sign-out and usage resets through it.
import { createSettingsBridgeClient, type SettingsEvents } from "@alwith/module-chat/settings"
import { emitTo, listen } from "@tauri-apps/api/event"
import { toast } from "sonner"

export const settingsEvents: SettingsEvents = { listen, emitTo }
export const settingsBridge = createSettingsBridgeClient(settingsEvents, (message) => {
  toast.error(message)
})
