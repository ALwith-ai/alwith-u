import { afterEach, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { StrictMode } from "react"

import { initI18n } from "@/lib/i18n"

import { AuthGate } from "../auth-gate"
import { authClient } from "../store"

await vi.mock("../store", () => ({
  authClient: { sendVerificationCode: vi.fn().mockResolvedValue(undefined) },
  loginPlatform: vi.fn(),
  usePlatformAuth: (select: (state: { isAuthenticated: boolean; isLoading: boolean }) => unknown) =>
    select({ isAuthenticated: false, isLoading: false })
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

test("verification cooldown starts at 60 seconds for initial sends and resends", async () => {
  await initI18n("en")
  vi.useFakeTimers()
  const start = 1_800_000_000_000
  let clock = start
  vi.spyOn(Date, "now").mockImplementation(() => clock++)
  render(
    <StrictMode>
      <AuthGate>
        <div>Signed in</div>
      </AuthGate>
    </StrictMode>
  )
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "user@example.test" } })
  await act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Send code" }))
    return Promise.resolve()
  })
  expect(authClient.sendVerificationCode).toHaveBeenCalledWith("user@example.test", "LOGIN")
  expect(screen.getByRole("button", { name: "Resend in 60s" })).toBeDisabled()
  clock += 1000
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(screen.getByRole("button", { name: "Resend in 59s" })).toBeDisabled()
  clock += 60_000
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000)
  })
  expect(screen.getByRole("button", { name: "Send code" })).toBeEnabled()
  await act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Send code" }))
    return Promise.resolve()
  })
  expect(screen.getByRole("button", { name: "Resend in 60s" })).toBeDisabled()
})

test("verification scope errors show a localized connection message without the API URL", async () => {
  await initI18n("zh-CN")
  vi.mocked(authClient.sendVerificationCode).mockRejectedValueOnce(
    "url not allowed on the configured scope: https://api-tc-dev.alwith.ai/api/v1/auth/send-code"
  )
  render(<AuthGate>Signed in</AuthGate>)
  fireEvent.change(screen.getByLabelText("邮箱"), { target: { value: "user@example.test" } })
  fireEvent.click(screen.getByRole("button", { name: "发送验证码" }))
  expect((await screen.findByRole("alert")).textContent).toBe("无法连接服务器，请检查网络连接")
  expect(screen.getByRole("button", { name: "发送验证码" })).toBeEnabled()
})
