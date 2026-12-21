import { expect, test, vi } from "bun:test"

import { render } from "@testing-library/react"

import { settingsStore } from "@/lib/settings-store"

import { ThemeProvider } from "../theme-provider"

await vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => "windows" }))

test("forced chat appearance leaves native theme ownership to the backdrop command", () => {
  const invoke = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal("isTauri", true)
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke })
  const preference = vi.spyOn(settingsStore, "get").mockReturnValue("light")
  try {
    const view = render(<ThemeProvider forced="dark">Chat</ThemeProvider>)
    expect(document.documentElement).toHaveClass("dark")
    expect(invoke).not.toHaveBeenCalled()
    view.rerender(<ThemeProvider>Chat</ThemeProvider>)
    expect(document.documentElement).toHaveClass("light")
    expect(invoke).toHaveBeenCalledExactlyOnceWith("plugin:app|set_app_theme", { theme: "light" }, undefined)
  } finally {
    preference.mockRestore()
    vi.unstubAllGlobals()
  }
})
