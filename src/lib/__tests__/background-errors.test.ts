import { beforeEach, expect, test, vi } from "bun:test"

import { RequestError } from "@agentclientprotocol/sdk/experimental/v2/unstable"
import { RuntimeRequestError } from "@alwith/api"
import { error as logError } from "@tauri-apps/plugin-log"
import { toast } from "sonner"

import { errorDetails, errorMessage, logBackgroundError, reportBackgroundError } from "../background-errors"

await vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
beforeEach(() => vi.clearAllMocks())

test("goal failures expose the cause across Runtime and ACP error boundaries", async () => {
  const details = "cannot update goal for thread test-session: no goal exists"
  const data = { details }
  const failures = [
    RequestError.internalError(data),
    new RuntimeRequestError("acpRequest", { code: -32603, message: "Internal error", data }),
    { code: -32603, message: "Internal error", data }
  ]
  const { reportActionError } = await import("../background-errors")
  for (const failure of failures) {
    reportActionError("chat/action", failure)
    expect(toast.error).toHaveBeenLastCalledWith(details)
  }
})

test("generic errors without details remain readable and specific messages take precedence", () => {
  expect(errorMessage(RequestError.internalError())).toBe("Internal error")
  expect(errorMessage({ code: -32603, message: "Please reconnect", data: { details: "transport closed" } })).toBe(
    "Please reconnect"
  )
  const circular = { code: -32603, message: "Internal error", data: {} }
  circular.data = circular
  expect(errorMessage(circular)).toBe("Internal error")
})

test("background logging preserves the cause without showing a notice", () => {
  logBackgroundError(
    "vibemon-sync/resource/vibemon-id",
    new Error("Download failed", { cause: new Error("TLS failure") })
  )
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("vibemon-sync/resource/vibemon-id"))
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("TLS failure"))
  expect(toast.error).not.toHaveBeenCalled()
})

test("concurrent operation failures share a notice id while each cause is logged", () => {
  reportBackgroundError("drive-startup", new Error("offline"))
  reportBackgroundError("drive-startup", new Error("timeout"))
  expect(toast.error).toHaveBeenNthCalledWith(1, "offline", expect.objectContaining({ id: "drive-startup" }))
  expect(toast.error).toHaveBeenNthCalledWith(2, "timeout", expect.objectContaining({ id: "drive-startup" }))
  expect(logError).toHaveBeenCalledTimes(2)
})

test("plain native errors and circular causes can be logged", () => {
  expect(errorDetails({ kind: "network", message: "reset" })).toContain("reset")
  const error = new Error("outer")
  error.cause = error
  expect(errorDetails(error)).toContain("[circular error cause]")
})

test("session notices show readable messages from native and RPC errors", () => {
  expect(errorMessage({ code: "window_unavailable", message: "Chat window closed" })).toBe("Chat window closed")
  expect(errorMessage({ error: { data: { detail: "The session could not be loaded" } } })).toBe(
    "The session could not be loaded"
  )
  expect(errorMessage(new Error("Disconnected"))).toBe("Disconnected")
  expect(errorMessage("Timed out")).toBe("Timed out")
})

test("Runtime errors retain ACP code and data alongside the stack", () => {
  const error = new RuntimeRequestError("acpRequest", {
    code: -32600,
    message: "Invalid request",
    data: "ACP v2 initialize may only be requested once per connection"
  })
  const details = errorDetails(error)
  expect(details).toContain("-32600")
  expect(details).toContain("initialize may only be requested once")
  expect(details).toContain("acpRequest")
})

test.each([
  { code: "native_failure", message: "Native operation failed" },
  { error: { data: { detail: "Native operation failed" } } },
  new Error("Native operation failed")
])("action errors display the message and log the original failure", async (failure) => {
  const { reportActionError } = await import("../background-errors")
  reportActionError("chat/action", failure)
  expect(toast.error).toHaveBeenCalledWith("Native operation failed")
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("[chat/action]"))
  expect(logError).toHaveBeenCalledWith(expect.stringContaining("Native operation failed"))
})

test("action errors retain supplemental descriptions and unknown structured details", async () => {
  const { reportActionError } = await import("../background-errors")
  const error = { message: "Failed", description: "Retry after reconnecting", code: 42 }
  reportActionError("sidebar/update", error)
  expect(toast.error).toHaveBeenCalledWith("Failed", { description: error.description })
  expect(logError).toHaveBeenCalledWith(expect.stringContaining('"code":42'))
  reportActionError("status-bar/action", { code: 42 })
  expect(toast.error).toHaveBeenLastCalledWith('{"code":42}')
})
