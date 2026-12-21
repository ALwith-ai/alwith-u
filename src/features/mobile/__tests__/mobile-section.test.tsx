import { afterEach, beforeAll, beforeEach, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

const host = vi.hoisted(() => ({
  status: vi.fn(),
  devices: vi.fn(),
  pair: vi.fn(),
  revoke: vi.fn(),
  enable: vi.fn()
}))
await vi.mock("@alwith/module-mobile/commands", () => ({
  commands: {
    mobileBridgeStatus: host.status,
    bridgeTrustedList: host.devices,
    bridgePairingStart: host.pair,
    bridgeTrustedRevoke: host.revoke
  }
}))
await vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }))
await vi.mock("@/lib/settings-store", () => ({ settingsStore: { subscribe: () => () => {} } }))
await vi.mock("../bridge", () => ({
  mobileEnabled: () => true,
  setMobileEnabled: host.enable,
  MOBILE_RELAY_URL: "wss://relay.test"
}))
await vi.mock("../phone-login-view", () => ({ PhoneLoginView: () => <div>Sign-in flow</div> }))
import { MobileSection } from "../mobile-section"

beforeAll(() => initI18n("en"))
beforeEach(() => {
  vi.useFakeTimers()
  host.status.mockResolvedValue({ running: true, connected: true, relayConnected: true })
  host.devices.mockResolvedValue([])
  host.revoke.mockResolvedValue(undefined)
  host.pair.mockResolvedValue({
    deviceId: "u",
    publicKeyB64: "key",
    code: "123456",
    hostApp: "u",
    expiresAt: Date.now() + 1000
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.resetAllMocks()
})
const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

test("the pairing row offers only reconnection until the relay is ready", async () => {
  host.status.mockResolvedValueOnce({ relayConnected: false })
  render(<MobileSection />)
  await flush()
  const row = within(screen.getByRole("group", { name: "Pair with this ALwith U" }))
  expect(row.queryByRole("button", { name: "Show pairing QR code" })).toBeNull()
  fireEvent.click(row.getByRole("button", { name: "Retry connection" }))
  await flush()
  expect(host.enable).toHaveBeenCalledWith(true)
  expect(host.pair).not.toHaveBeenCalled()
  expect(row.getByRole("button", { name: "Show pairing QR code" })).toBeEnabled()
  expect(row.queryByRole("button", { name: "Retry connection" })).toBeNull()
})

test("keeps expired pairing visible with a refresh action and keeps sign-in in account settings", async () => {
  render(<MobileSection />)
  await flush()
  expect(screen.getByText(/No phones paired yet/)).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Show pairing QR code" }))
  await flush()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100)
  })
  expect(screen.getByText(/This pairing QR code has expired/)).toBeVisible()
  expect(screen.getByRole("button", { name: "Refresh pairing QR code" })).toBeEnabled()
  expect(screen.queryByRole("button", { name: "Sign in on phone" })).not.toBeInTheDocument()
})

test("successful polling does not erase an action failure", async () => {
  host.pair.mockRejectedValue(new Error("Pairing unavailable"))
  render(<MobileSection />)
  await flush()
  fireEvent.click(screen.getByRole("button", { name: "Show pairing QR code" }))
  await flush()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2100)
  })
  expect(screen.getByRole("alert")).toHaveTextContent("Pairing unavailable")
})

test("identifies trusted devices and revokes only after confirmation", async () => {
  host.devices.mockResolvedValue([
    { deviceId: "phone-12345678", name: "My phone", model: "iPhone", pairedAt: 1700000000000 }
  ])
  render(<MobileSection />)
  await flush()
  expect(screen.getByText("iPhone · 12345678")).toBeVisible()
  expect(screen.getByRole("list", { name: "Paired phones" })).toBeVisible()
  fireEvent.click(screen.getByRole("button", { name: "Unpair" }))
  expect(host.revoke).not.toHaveBeenCalled()
  const dialog = screen.getByRole("alertdialog")
  expect(within(dialog).getByText(/ALwith account will stay signed in/)).toBeVisible()
  fireEvent.click(within(dialog).getByRole("button", { name: "Unpair" }))
  await flush()
  expect(host.revoke).toHaveBeenCalledWith("phone-12345678")
  expect(screen.queryByText("My phone")).not.toBeInTheDocument()
})

test("keeps the reported device name above the model name sent by the phone", async () => {
  host.devices.mockResolvedValue([
    { deviceId: "phone-6997a50e", name: "iPhone", model: "iPhone 11 Pro Max", pairedAt: 1796261794000 }
  ])
  render(<MobileSection />)
  await flush()
  const row = screen.getByRole("listitem")
  const [name, model] = within(row).getAllByRole("paragraph")
  expect(name).toHaveTextContent(/^iPhone$/)
  expect(model).toHaveTextContent(/^iPhone 11 Pro Max · 6997a50e$/)
  fireEvent.click(within(row).getByRole("button", { name: "Unpair" }))
  expect(within(screen.getByRole("alertdialog")).getByRole("heading")).toHaveTextContent("Unpair “iPhone”?")
})

test("keeps a custom device name alongside the reported model", async () => {
  host.devices.mockResolvedValue([
    { deviceId: "phone-12345678", name: "My phone", model: "iPhone 12", pairedAt: 1700000000000 }
  ])
  render(<MobileSection />)
  await flush()
  const row = screen.getByRole("listitem")
  expect(within(row).getByText("My phone", { exact: true })).toBeVisible()
  expect(within(row).getByText("iPhone 12 · 12345678", { exact: true })).toBeVisible()
})

test("preserves the original title fallback when the phone reports no name", async () => {
  host.devices.mockResolvedValue([
    { deviceId: "phone-12345678", name: "", model: "iPhone13,2", pairedAt: 1700000000000 }
  ])
  render(<MobileSection />)
  await flush()
  const [title, model] = within(screen.getByRole("listitem")).getAllByRole("paragraph")
  expect(title).toHaveTextContent(/^iPhone13,2$/)
  expect(model).toHaveTextContent(/^iPhone13,2 · 12345678$/)
})

test.each([
  { name: "iPhone", model: "iPhone99,1" },
  { name: "iPad", model: "iPad (iPad99,1)" }
])("displays the stored model verbatim for $name", async ({ name, model }) => {
  host.devices.mockResolvedValue([{ deviceId: "phone-12345678", name, model, pairedAt: 1700000000000 }])
  render(<MobileSection />)
  await flush()
  const row = screen.getByRole("listitem")
  expect(within(row).getByText(name, { exact: true })).toBeVisible()
  expect(within(row).getByText(`${model} · 12345678`, { exact: true })).toBeVisible()
})
