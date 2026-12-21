import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { error as logError } from "@tauri-apps/plugin-log"
import { toast } from "sonner"

import { installGlobalErrorHandlers } from "../global-errors"

await vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
let dispose: () => void
beforeEach(() => {
  vi.clearAllMocks()
  dispose = installGlobalErrorHandlers(window, "test/unhandled")
})
afterEach(() => dispose())

function reject(reason: unknown) {
  const event = new Event("unhandledrejection")
  Object.defineProperty(event, "reason", { value: reason })
  window.dispatchEvent(event)
}

test("structured rejections show their message and retain diagnostic fields", () => {
  reject({
    error: { data: { detail: "Notification permission failed" } },
    code: "permission_denied"
  })
  expect(toast.error).toHaveBeenCalledWith("Notification permission failed")
  expect(logError).toHaveBeenCalledWith(expect.stringContaining('"code":"permission_denied"'))
  expect(logError).not.toHaveBeenCalledWith(expect.stringContaining("[object Object]"))
})

test("repeated failures log each occurrence without hiding different object errors", () => {
  reject({ message: "Failed", code: "first" })
  reject({ message: "Failed", code: "first" })
  reject({ message: "Failed", code: "second" })
  expect(toast.error).toHaveBeenCalledTimes(2)
  expect(logError).toHaveBeenCalledTimes(3)
})

test("unknown objects retain their content and disposed handlers stop reporting", () => {
  reject({ code: 42 })
  expect(toast.error).toHaveBeenCalledWith('{"code":42}')
  dispose()
  reject({ message: "Stopped" })
  expect(toast.error).toHaveBeenCalledTimes(1)
})

test("native script errors retain their nested cause and layout noise is ignored", () => {
  window.dispatchEvent(
    new ErrorEvent("error", {
      message: "Script error",
      error: new Error("Operation failed", { cause: { code: "native_failure", detail: "Window closed" } })
    })
  )
  expect(toast.error).toHaveBeenCalledWith("Operation failed")
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("Window closed"))
  window.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop limit exceeded" }))
  expect(toast.error).toHaveBeenCalledTimes(1)
})
