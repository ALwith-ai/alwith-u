import { expect, test, vi } from "bun:test"

import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import { act, fireEvent, render, within } from "@testing-library/react"

import { ErrorBoundary } from "@/components/error-boundary"
import { ThemeProvider } from "@/components/theme-provider"
import { initI18n } from "@/lib/i18n"

const draft = vi.hoisted(() => ({ broken: true }))
await vi.mock("../draft-chat", async (original) => ({
  ...(await original<typeof import("../draft-chat")>()),
  DraftChat: () => {
    if (draft.broken) throw new Error("Chat render failed")
    return <textarea aria-label="Test composer" />
  }
}))

test("corrupt browser history does not block App startup, and chat rendering can recover within the shell", async () => {
  const libraryKey = "alwith.browser.library.v1"
  localStorage.setItem(libraryKey, "{")
  mockWindows("main")
  mockIPC(() => undefined, { shouldMockEvents: true })
  await initI18n("en")
  const { App } = await import("@/app")
  const { client } = await import("@/lib/client")
  const connect = vi.spyOn(client, "connect").mockResolvedValue()
  const view = render(
    <ThemeProvider>
      <ErrorBoundary fallback={<div>Global failure</div>}>
        <App
          initialPreferences={{
            sidebarPinned: true,
            lastProjectDirectory: null,
            language: "en",
            modelSelections: { main: null, chat: null },
            navigationSoundMode: "none",
            navigationInstrument: "acoustic_grand_piano",
            chatFontFamily: "system",
            chatFontSize: 14,
            externalEditor: null
          }}
        />
      </ErrorBoundary>
    </ThemeProvider>,
    { onCaughtError: vi.fn() }
  )
  try {
    const chatError = await view.findByText("The chat could not be displayed.")
    const sidebar = view.getByText("Chats", { exact: true })
    expect(sidebar).toBeInTheDocument()
    expect(localStorage.getItem(`${libraryKey}.recovery`)).toBe("{")
    expect(view.queryByText("Global failure")).not.toBeInTheDocument()
    draft.broken = false
    fireEvent.click(within(chatError.parentElement!).getByRole("button", { name: "Retry" }))
    expect(await view.findByRole("textbox", { name: "Test composer" })).toBeVisible()
    expect(sidebar).toBeInTheDocument()
  } finally {
    await act(() => Promise.resolve(view.unmount()))
    connect.mockRestore()
    localStorage.removeItem(libraryKey)
    localStorage.removeItem(`${libraryKey}.recovery`)
    clearMocks()
  }
}, 15_000)
