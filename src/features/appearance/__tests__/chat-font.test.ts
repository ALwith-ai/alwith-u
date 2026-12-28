import { afterEach, expect, test, vi } from "bun:test"

import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks"

import { settingsFixture } from "@/lib/__tests__/settings-fixture"
import { currentPreferences } from "@/lib/preferences"

import { chatFontStore, hydrateChatFont, setChatFontFamily, setChatFontSize } from "../chat-font"

afterEach(() => {
  vi.restoreAllMocks()
  clearMocks()
})

test("the saved chat font and size style the document from startup", () => {
  settingsFixture({ "chat.fontFamily": "opendyslexic", "chat.fontSize": 18 })
  const preferences = currentPreferences()
  hydrateChatFont({ fontFamily: preferences.chatFontFamily, fontSize: preferences.chatFontSize })
  expect(document.documentElement.style.getPropertyValue("--font-chat")).toStartWith("OpenDyslexic")
  expect(document.documentElement.style.getPropertyValue("--chat-font-size")).toBe("18px")
})

test("choosing a chat font or size applies it at once and saves it", async () => {
  const fixture = settingsFixture({})
  mockWindows("settings")
  mockIPC(() => null, { shouldMockEvents: true })
  await setChatFontFamily("inter")
  await setChatFontSize(16)
  expect(chatFontStore.getState()).toEqual({ fontFamily: "inter", fontSize: 16 })
  expect(document.documentElement.style.getPropertyValue("--font-chat")).toStartWith('"Inter Variable"')
  expect(document.documentElement.style.getPropertyValue("--chat-font-size")).toBe("16px")
  expect(fixture.values.get("chat.fontFamily")).toBe("inter")
  expect(fixture.values.get("chat.fontSize")).toBe(16)
})
