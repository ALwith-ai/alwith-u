import { expect, test, vi } from "bun:test"

import { DesktopUpdateStatus } from "@alwith/module-desktop-shell/react"
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks"
import { error as logError } from "@tauri-apps/plugin-log"
import { fireEvent, render, waitFor } from "@testing-library/react"
import { toast } from "sonner"

import { initI18n } from "@/lib/i18n"
import { updateErrorHandler } from "@/lib/update-errors"

await initI18n("zh-CN")

test("an install failure shows one toast per attempt and leaves the update button ready without inline errors", async () => {
  const notify = vi.spyOn(toast, "error").mockImplementation(() => "update-error")
  const install = vi.fn(() => Promise.reject(new Error("Update failed", { cause: new Error("Disk full") })))
  const original = Reflect.getOwnPropertyDescriptor(window, "isTauri")
  Object.assign(window, { isTauri: true })
  mockIPC(
    (command) => {
      if (command === "plugin:alwith-desktop-shell|updater_state")
        return { type: "ready", update: { version: "1.2.3", signature: "fixture" } }
      if (command === "plugin:alwith-desktop-shell|confirm") return true
      if (command === "plugin:alwith-desktop-shell|updater_install_and_relaunch") return install()
      return undefined
    },
    { shouldMockEvents: true }
  )
  const status = () => <DesktopUpdateStatus onError={updateErrorHandler("sidebar")} />
  const view = render(status())
  try {
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    expect(notify).toHaveBeenCalledWith("更新安装失败，请稍后重试。")
    expect(logError).toHaveBeenCalledWith(
      expect.stringMatching(/sidebar\/update phase=install target=1\.2\.3.*Update failed.*Disk full/s)
    )
    expect(view.queryByRole("alert")).toBeNull()
    view.rerender(status())
    const button = view.getByRole("button", { name: /1\.2\.3/ })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(2))
    expect(install).toHaveBeenCalledTimes(2)
    expect(button).toBeEnabled()
    expect(view.queryByText("Update failed")).toBeNull()
  } finally {
    view.unmount()
    clearMocks()
    if (original) Object.defineProperty(window, "isTauri", original)
    else Reflect.deleteProperty(window, "isTauri")
    notify.mockRestore()
  }
})
