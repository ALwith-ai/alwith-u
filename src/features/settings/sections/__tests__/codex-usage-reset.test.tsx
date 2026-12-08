import { act, fireEvent, render, waitFor, within } from "@testing-library/react"
import { toast } from "sonner"
import { beforeAll, expect, test, vi } from "vitest"

import type { ResetCreditAttempt, ResetCreditOutcome } from "@/lib/codex-rate-limit-reset"
import { initI18n } from "@/lib/i18n"

import { CodexUsageReset } from "../codex-usage-reset"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))

beforeAll(async () => {
  await initI18n("en")
})

test.each(["reset", "alreadyRedeemed"] as const)("confirms, retries and handles %s silently", async (outcome) => {
  const pending = Promise.withResolvers<ResetCreditOutcome>()
  const redeem = vi
    .fn<(attempt: ResetCreditAttempt) => Promise<ResetCreditOutcome>>()
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockReturnValueOnce(pending.promise)
  const view = render(
    <CodexUsageReset
      credits={{
        accountKey: "account",
        availableCount: 2,
        credits: ["one", "two"].map((id) => ({
          id,
          status: "available",
          resetType: "codexRateLimits",
          title: "Full reset",
          description: "Thanks for using Codex! You've been granted one free rate limit reset.",
          grantedAt: 1796000000,
          expiresAt: 1797000000
        }))
      }}
      disabled={false}
      redeem={redeem}
    />
  )
  expect(view.getByText("2 available")).toBeVisible()
  expect(view.getAllByText("Full reset")).toHaveLength(2)
  expect(view.queryByText(/Thanks for using Codex/)).not.toBeInTheDocument()
  expect(view.getAllByText(/^Expires/)).toHaveLength(2)
  const button = view.getAllByRole("button", { name: "Reset" })[1]
  if (!button) throw new Error("Second reset credit is missing")
  fireEvent.click(button)
  expect(redeem).not.toHaveBeenCalled()
  fireEvent.click(within(await view.findByRole("dialog")).getByRole("button", { name: "Cancel" }))
  expect(redeem).not.toHaveBeenCalled()

  fireEvent.click(button)
  const dialog = within(await view.findByRole("dialog"))
  await act(() => Promise.try(() => fireEvent.click(dialog.getByRole("button", { name: "Reset" }))))
  const attempt = redeem.mock.calls[0]?.[0]
  expect(attempt).toMatchObject({ accountKey: "account", creditId: "two" })
  expect(attempt?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
  fireEvent.click(dialog.getByRole("button", { name: "Reset" }))
  expect(redeem.mock.calls[1]).toEqual(redeem.mock.calls[0])
  const loading = dialog.getByRole("button", { name: "Resetting…" })
  expect(loading).toBeDisabled()
  expect(loading).toHaveAttribute("aria-busy", "true")
  await act(() => Promise.try(() => pending.resolve(outcome)))
  await waitFor(() => expect(view.queryByRole("dialog")).not.toBeInTheDocument())
  expect(toast.success).not.toHaveBeenCalled()
  expect(toast.info).not.toHaveBeenCalled()
})
