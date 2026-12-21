import { expect, test, vi } from "bun:test"

import { error as logError } from "@tauri-apps/plugin-log"
import { fireEvent, render } from "@testing-library/react"
import { toast } from "sonner"

import { initI18n } from "@/lib/i18n"

import { AppStatusBar } from "../app-status-bar"

await vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
await vi.mock("@alwith/module-desktop-shell/status-item", async (original) => ({
  ...(await original<object>()),
  DesktopStatusBar: ({ onError }: { onError: (error: unknown) => void }) => (
    <button onClick={() => onError({ error: { message: "CLI unavailable", code: 17 } })}>Read CLI</button>
  )
}))

await initI18n("en")

test("status bar exposes nested messages and logs the underlying failure", () => {
  const view = render(<AppStatusBar />)
  fireEvent.click(view.getByRole("button", { name: "Read CLI" }))
  expect(toast.error).toHaveBeenCalledWith("CLI unavailable")
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("[status-bar/action]"))
  expect(logError).toHaveBeenCalledWith(expect.stringContaining('"code":17'))
})
