import { error as logError } from "@tauri-apps/plugin-log"
import { renderHook } from "@testing-library/react"
import { toast } from "sonner"
import { expect, test, vi } from "vitest"

import { initI18n } from "@/lib/i18n"

import { useChatHost } from "../chat-host"

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }))
vi.mock("../codex/activity-host", () => ({ useChatActivityHost: () => ({}) }))

await initI18n("en")

test("chat reports structured failures with their description and diagnostic context", () => {
  const { result } = renderHook(() => useChatHost())
  result.current.reportError?.({ message: "Reply failed", description: "Please retry", code: -32000 })
  expect(toast.error).toHaveBeenCalledWith("Reply failed", { description: "Please retry" })
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("[chat/action]"))
  expect(logError).toHaveBeenCalledWith(expect.stringContaining('"code":-32000'))
})
