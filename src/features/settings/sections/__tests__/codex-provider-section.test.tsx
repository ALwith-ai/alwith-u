import { act, fireEvent, render } from "@testing-library/react"
import { beforeAll, expect, test, vi } from "vitest"

import { initI18n } from "@/lib/i18n"
import type { SettingsAccount } from "@/lib/settings-bridge"

import { CodexAccountSummary } from "../codex-provider-section"

beforeAll(async () => {
  await initI18n("en")
})

test("Codex loading resolves to real usage without presenting a signed-out action", async () => {
  const signOut = vi.fn(() => {})
  const view = render(<CodexAccountSummary account={undefined} disabled={false} onSignOut={signOut} />)
  expect(view.getByLabelText("Codex").getAttribute("aria-busy")).toBe("true")
  expect(view.queryByRole("button")).toBeNull()
  const account: SettingsAccount = {
    account: {
      account: { type: "chatgpt", email: "test@example.test", planType: "pro", workspaceName: null },
      requiresOpenaiAuth: true,
      workspaceRouting: null,
      userId: null
    },
    rateLimits: {
      limitId: null,
      limitName: null,
      credits: null,
      individualLimit: null,
      spendControlReached: null,
      planType: "pro",
      normalModelSlug: null,
      rateLimitReachedType: null,
      primary: { usedPercent: 27, windowDurationMins: 10080, resetsAt: null },
      secondary: null
    }
  }
  view.rerender(<CodexAccountSummary account={account} disabled={false} onSignOut={signOut} />)
  expect(view.getByLabelText("Codex").getAttribute("aria-busy")).toBe("false")
  expect(view.getByText("test@example.test · Pro")).toBeTruthy()
  expect(view.getAllByRole("progressbar")).toHaveLength(1)
  expect(view.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("73")
  expect(view.getByText("73% remaining")).toBeTruthy()
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button"))))
  expect(signOut).toHaveBeenCalledTimes(1)
  view.rerender(<CodexAccountSummary account={null} disabled={false} onSignOut={signOut} />)
  expect(view.getByText("Unable to read account status")).toBeTruthy()
  expect(view.queryByText("Not signed in")).toBeNull()
  expect(view.queryByRole("progressbar")).toBeNull()
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Sign out" }))))
  expect(signOut).toHaveBeenCalledTimes(2)
  view.rerender(<CodexAccountSummary account={null} disabled={true} onSignOut={signOut} />)
  expect(view.getByRole("button", { name: "Sign out" })).toBeDisabled()
  fireEvent.click(view.getByRole("button", { name: "Sign out" }))
  expect(signOut).toHaveBeenCalledTimes(2)
  view.rerender(
    <CodexAccountSummary
      account={{
        account: { account: null, requiresOpenaiAuth: true, workspaceRouting: null, userId: null },
        rateLimits: null
      }}
      disabled={false}
      onSignOut={signOut}
    />
  )
  expect(view.getByText("Not signed in")).toBeTruthy()
  expect(view.queryByText("Unable to read account status")).toBeNull()
  expect(view.queryByRole("button", { name: "Sign out" })).toBeNull()
})
