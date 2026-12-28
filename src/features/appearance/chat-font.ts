// The chat font and chat font size the user chose in Settings > Appearance. The options and the
// CSS variables belong to the shared chat module; this store persists the choice and applies it.
import { applyChatFont, applyChatFontSize, type ChatFontFamily } from "@alwith/module-chat/chat-font"
import { createStore } from "zustand/vanilla"

import { savePreference } from "@/lib/preferences"

export type ChatFontState = {
  fontFamily: ChatFontFamily
  fontSize: number
}

export const chatFontStore = createStore<ChatFontState>(() => ({ fontFamily: "system", fontSize: 14 }))

chatFontStore.subscribe((state) => {
  applyChatFont(state.fontFamily)
  applyChatFontSize(state.fontSize)
})

export function hydrateChatFont(state: ChatFontState): void {
  chatFontStore.setState(state)
}

export async function setChatFontFamily(fontFamily: ChatFontFamily): Promise<void> {
  chatFontStore.setState({ fontFamily })
  await savePreference("chatFontFamily", fontFamily)
}

export async function setChatFontSize(fontSize: number): Promise<void> {
  chatFontStore.setState({ fontSize })
  await savePreference("chatFontSize", fontSize)
}
