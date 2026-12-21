import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

import { ExtensionsSection } from "../extensions-section"
import type { InstallResult, PreparedInstall } from "../install-service"

const ports = vi.hoisted(() => ({
  prepare: vi.fn(),
  install: vi.fn(),
  report: vi.fn(),
  success: vi.fn(),
  refresh: vi.fn(),
  serviceError: null as string | null
}))
await vi.mock("@/bindings", () => ({ commands: { extensionPrepareInstall: ports.prepare } }))
await vi.mock("../install-service", () => ({ executePreparedInstall: ports.install }))
await vi.mock("../startup-import-control", () => ({
  refreshExtensions: ports.refresh,
  updateAndReloadExtension: vi.fn()
}))
await vi.mock("sonner", () => ({ toast: { success: ports.success } }))
await vi.mock("../runtime", () => ({ reportExtensionError: ports.report }))
await vi.mock("../use-extensions", () => ({
  useExtensions: () => ({
    runtime: { refresh: ports.refresh },
    state: {
      busy: false,
      errors: ports.serviceError ? { service: ports.serviceError } : {},
      native: { installations: [], pending: [] }
    },
    host: { views: [], instances: [] }
  })
}))

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: Error): void } {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}
const selected: PreparedInstall = {
  format: "current",
  path: "/extension",
  id: "notes",
  version: "1.0.0",
  digest: "revision"
}
const installed: InstallResult = {
  id: "notes",
  version: "1.0.0",
  packageRevision: "revision",
  installed: true,
  enabled: false,
  activeInMainWindow: false,
  error: null
}
beforeEach(async (): Promise<void> => {
  vi.clearAllMocks()
  ports.serviceError = null
  await initI18n("en")
})
afterEach(cleanup)

test("service retry stays disabled until full recovery completes", async (): Promise<void> => {
  ports.serviceError = "Storage unavailable"
  const pending = deferred<void>()
  ports.refresh.mockReturnValue(pending.promise)
  render(<ExtensionsSection />)
  fireEvent.click(screen.getByRole("button", { name: "Retry" }))
  expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled()
  expect(ports.refresh).toHaveBeenCalledOnce()
  await act(async () => {
    pending.resolve()
    await pending.promise
  })
  expect(ports.report).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled()
})

test("shows preparation and installation until completion, then reports success", async (): Promise<void> => {
  const preparation = deferred<PreparedInstall | null>()
  const installation = deferred<InstallResult>()
  ports.prepare.mockReturnValue(preparation.promise)
  ports.install.mockReturnValue(installation.promise)
  render(<ExtensionsSection />)
  fireEvent.click(screen.getByRole("button", { name: "Install from folder" }))
  expect(screen.getByRole("status")).toHaveTextContent("Preparing extension installation…")
  expect(screen.getByRole("button", { name: "Install from folder" })).toBeDisabled()
  await act(() => Promise.try(() => preparation.resolve(selected)))
  expect(screen.getByRole("status")).toHaveTextContent("Installing extension…")
  expect(ports.install).toHaveBeenCalledOnce()
  await act(() => Promise.try(() => installation.resolve(installed)))
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.getByRole("button", { name: "Install from folder" })).toBeEnabled()
  expect(ports.success).toHaveBeenCalledWith("notes installed")
})

test("cancelling the folder picker clears progress without installing or reporting success", async (): Promise<void> => {
  const preparation = deferred<PreparedInstall | null>()
  ports.prepare.mockReturnValue(preparation.promise)
  render(<ExtensionsSection />)
  fireEvent.click(screen.getByRole("button", { name: "Install from folder" }))
  await act(() => Promise.try(() => preparation.resolve(null)))
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.getByRole("button", { name: "Install from folder" })).toBeEnabled()
  expect(ports.install).not.toHaveBeenCalled()
  expect(ports.success).not.toHaveBeenCalled()
})

test.each(["preparation", "installation", "activation"])(
  "%s failure clears progress and reports the error",
  async (phase): Promise<void> => {
    const error = new Error("Installation failed")
    ports.prepare.mockImplementation((): Promise<PreparedInstall> => {
      return Promise.try(() => {
        if (phase === "preparation") throw error
        return selected
      })
    })
    ports.install.mockImplementation((): Promise<InstallResult> => {
      return Promise.try(() => {
        if (phase === "installation") throw error
        return { ...installed, error: { code: "activationFailed", message: error.message } }
      })
    })
    render(<ExtensionsSection />)
    await act(() => Promise.try(() => fireEvent.click(screen.getByRole("button", { name: "Install from folder" }))))
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.getByRole("button", { name: "Install from folder" })).toBeEnabled()
    expect(ports.report).toHaveBeenCalledWith(expect.objectContaining({ message: error.message }))
    expect(ports.success).not.toHaveBeenCalled()
  }
)
