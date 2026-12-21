import { beforeAll, beforeEach, expect, test, vi } from "bun:test"

import { act, fireEvent, render, waitFor, within } from "@testing-library/react"

import { logBackgroundError } from "@/lib/background-errors"
import { initI18n } from "@/lib/i18n"
import type { ProviderSnapshot } from "@/lib/providers"

import { ProviderSection } from "../provider-section"

const port = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  onChanged: vi.fn(() => Promise.resolve(() => {}))
}))
const account = vi.hoisted(() => ({ refresh: vi.fn(async () => {}), topUp: vi.fn(async () => {}) }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
await vi.mock("sonner", () => ({ toast }))
await vi.mock("@/lib/providers", async (original) => ({
  ...(await original<typeof import("@/lib/providers")>()),
  providersPort: port
}))
await vi.mock("@/lib/background-errors", async (original) => ({
  ...(await original<typeof import("@/lib/background-errors")>()),
  logBackgroundError: vi.fn()
}))
await vi.mock("@/features/auth/store", () => ({ requestAccountProviderRefresh: account.refresh }))
await vi.mock("@/features/auth/open-account", () => ({ openPlatformTopUp: account.topUp }))
await vi.mock("@/lib/settings-bridge", () => ({
  settingsBridge: {
    useSettingsAgent: () => ({ name: "Codex", version: "1", authMethods: [], actions: [] }),
    useSettingsAccount: () => ({
      account: {
        account: { type: "chatgpt", email: "u@example.com", planType: "plus" },
        requiresOpenaiAuth: true,
        workspaceRouting: null,
        userId: null
      },
      rateLimits: null,
      resetCredits: { accountKey: "account", availableCount: 1, credits: null }
    }),
    requestSignIn: vi.fn(),
    requestSignOut: vi.fn(),
    requestActionResponse: vi.fn(),
    requestResetRateLimits: vi.fn()
  }
}))

const snapshot = (revision: number, configured: boolean): ProviderSnapshot => ({
  revision,
  appliedRevision: revision,
  status: "applied",
  error: null,
  customProviders: [],
  providers: configured ? { deepseek: { configured: true, region: null, base_url: null } } : {}
})

beforeAll(async () => {
  await initI18n("en")
})
beforeEach(() => {
  vi.clearAllMocks()
  port.read.mockResolvedValue(snapshot(3, true))
})

async function section() {
  const view = render(<ProviderSection />)
  await waitFor(() => expect(view.getByRole("heading", { name: "Other models" })).toBeInTheDocument())
  fireEvent.click(view.getByRole("button", { name: "DeepSeek" }))
  const input = view.getAllByLabelText("API key").find((element) => !element.closest("[hidden]"))
  const row = input?.closest(".space-y-5")
  if (!(row instanceof HTMLElement)) throw new Error("DeepSeek settings missing")
  return { view, row: within(row) }
}

test("the module's section runs on U's port and settings bridge, with account models and toasts", async () => {
  const { view, row } = await section()
  const codex = within(view.getByRole("region", { name: "Codex" }))
  expect(codex.getByText("u@example.com · Plus")).toBeInTheDocument()
  expect(view.getByRole("region", { name: "Usage limit resets" })).toHaveTextContent("1 available")
  expect(view.getByRole("heading", { name: "Claude" })).toBeInTheDocument()
  expect(account.refresh).toHaveBeenCalledTimes(1)
  fireEvent.click(view.getByRole("button", { name: "Top up" }))
  expect(account.topUp).toHaveBeenCalledTimes(1)

  // Removing a saved key asks first; the confirmed removal goes to the port and is announced.
  const removal = Promise.withResolvers<ProviderSnapshot>()
  port.save.mockReturnValueOnce(removal.promise)
  fireEvent.click(row.getByRole("button", { name: "Remove" }))
  expect(port.save).not.toHaveBeenCalled()
  const confirmation = within(view.getByRole("alertdialog"))
  await act(() => Promise.try(() => fireEvent.click(confirmation.getByRole("button", { name: "Remove" }))))
  expect(port.save).toHaveBeenCalledExactlyOnceWith(3, "deepseek", null)
  await waitFor(() => expect(view.queryByRole("alertdialog")).not.toBeInTheDocument())
  await act(() => Promise.try(() => removal.resolve(snapshot(4, false))))
  expect(toast.success).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("DeepSeek"))
})

test("a failed save is shown and logged without the credential", async () => {
  const { row } = await section()
  port.save.mockRejectedValue({ code: "runtime", message: "Rejected Bearer sk-secret-value" })
  const input = row.getByLabelText("API key")
  input.focus()
  fireEvent.input(input, { target: { value: "sk-secret-value" } })
  await act(() => Promise.try(() => fireEvent.click(row.getByRole("button", { name: "Save" }))))
  expect(toast.error).toHaveBeenCalledTimes(1)
  expect(String(toast.error.mock.calls[0]?.[0])).toContain("Rejected")
  expect(String(toast.error.mock.calls[0]?.[0])).not.toContain("sk-secret")
  expect(logBackgroundError).toHaveBeenCalledExactlyOnceWith("providers/save", expect.not.stringContaining("sk-secret"))
})
