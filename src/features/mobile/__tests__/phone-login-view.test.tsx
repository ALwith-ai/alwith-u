import { afterEach, beforeAll, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

const request = vi.hoisted(() => vi.fn<(path: string, method: string, body?: unknown) => Promise<unknown>>())
await vi.mock("@/features/auth/store", () => ({ platformApiRequest: request }))
import { PhoneLoginView } from "../phone-login-view"

beforeAll(() => initI18n("en"))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

test.each([
  { reported: "iPhone12,5", displayed: "iPhone12,5" },
  { reported: "iPhone 15 Plus", displayed: "iPhone 15 Plus" },
  { reported: "iPhone99,1", displayed: "iPhone99,1" },
  { reported: "Test iPhone", displayed: "Test iPhone" }
])("shows $displayed for $reported and requires explicit sign-in confirmation", async ({ reported, displayed }) => {
  vi.useFakeTimers()
  const confirmation = Promise.withResolvers<void>()
  request.mockImplementation((path: string) => {
    if (path.endsWith("/status"))
      return Promise.resolve({ status: "SCANNED", device_id: "phone-123", device_name: reported })
    if (path.endsWith("/confirm")) return confirmation.promise
    return Promise.resolve({ qr_ticket: "ticket", qr_content: "alwith://mobile-login?ticket=ticket", expires_in: 120 })
  })
  const continuePairing = vi.fn()
  render(<PhoneLoginView onBack={() => {}} onContinue={continuePairing} />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
  expect(request).toHaveBeenCalledWith("/api/v1/auth/qr/mobile-tickets", "POST", undefined)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500)
  })
  expect(screen.getByText(displayed)).toBeVisible()
  expect(request.mock.calls.some(([path]) => path.endsWith("/confirm"))).toBe(false)
  const confirm = screen.getByRole("button", { name: "Confirm sign-in" })
  fireEvent.click(confirm)
  expect(confirm).toBeDisabled()
  expect(screen.getByText(displayed)).toBeVisible()
  expect(request).toHaveBeenCalledWith("/api/v1/auth/qr/mobile-tickets/confirm", "POST", { qr_ticket: "ticket" })
  await act(() => Promise.resolve(confirmation.resolve()))
  expect(screen.getByText("Phone sign-in approved")).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Continue to pair with this U" }))
  expect(continuePairing).toHaveBeenCalledOnce()
})
