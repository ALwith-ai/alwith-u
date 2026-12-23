import { afterEach, beforeAll, beforeEach, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"

import i18n, { initI18n } from "@/lib/i18n"

const host = vi.hoisted(() => ({
  status: vi.fn(),
  devices: vi.fn(),
  pair: vi.fn(),
  revoke: vi.fn(),
  enable: vi.fn(),
  enabled: vi.fn(() => true)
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
  mobileEnabled: host.enabled,
  setMobileEnabled: host.enable,
  MOBILE_RELAY_URL: "wss://relay.test"
}))
await vi.mock("../phone-login-view", () => ({ PhoneLoginView: () => <div>Sign-in flow</div> }))
import { MobileSection } from "../mobile-section"

beforeAll(() => initI18n("en"))
beforeEach(() => {
  vi.useFakeTimers()
  host.enabled.mockReturnValue(true)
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
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
const flush = (): Promise<void> => advance(0)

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
  await advance(1100)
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
  await advance(2100)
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

const ready = { running: true, connected: true, relayConnected: true }
const offline = { running: true, connected: false, relayConnected: false }
const local = { ...offline, localAvailable: true }
const stopped = { ...offline, running: false }

test.each([
  [{ ...local, recoveryAttempt: 1 }, "Only local network connections are available."],
  [{ ...local, recoveryAttempt: 4 }, "Only local network connections are available."],
  [{ ...offline, connected: true }, "Only local network connections are available."],
  [{ ...offline, recoveryAttempt: 1 }, "Connection failed. Retrying automatically…"],
  [{ ...offline, recoveryAttempt: 4 }, "Connection failed. Retrying automatically…"]
])("waits five seconds before showing a persistent connection issue for %j", async (status, message) => {
  host.status.mockResolvedValue(status)
  render(<MobileSection />)
  await flush()
  await advance(4999)
  expect(screen.getByText("Connecting…")).toBeVisible()
  await advance(1)
  expect(screen.getByText(message)).toBeVisible()
  expect(screen.getByRole("button", { name: "Retry connection" })).toBeEnabled()
})

test("keeps the pairing row stable during a brief outage without allowing QR generation", async () => {
  render(<MobileSection />)
  await flush()
  const generate = screen.getByRole("button", { name: "Show pairing QR code" })
  host.status.mockResolvedValue(offline)
  await advance(2000)
  expect(generate).toBeDisabled()
  fireEvent.click(generate)
  expect(host.pair).not.toHaveBeenCalled()
  host.status.mockResolvedValue(ready)
  await advance(2000)
  expect(generate).toBeEnabled()
  await advance(4000)
  expect(screen.getByText("Ready. Scan the QR code with your phone to pair.")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Retry connection" })).toBeNull()
})

test("uses the latest route when the delay ends and clears the warning on recovery", async () => {
  host.status.mockResolvedValue(offline)
  render(<MobileSection />)
  await flush()
  host.status.mockResolvedValue(local)
  await advance(4000)
  await advance(1000)
  expect(screen.getByText("Only local network connections are available.")).toBeVisible()
  host.status.mockResolvedValue(ready)
  await advance(1000)
  expect(screen.getByRole("button", { name: "Show pairing QR code" })).toBeEnabled()
  host.status.mockResolvedValue(offline)
  await advance(2000)
  expect(screen.queryByText(/Retrying automatically/)).toBeNull()
  await advance(5000)
  expect(screen.getByText(/Retrying automatically/)).toBeVisible()
})

test("shows a stopped service immediately and cancels any delayed retry message", async () => {
  host.status.mockResolvedValue(local)
  render(<MobileSection />)
  await flush()
  host.status.mockResolvedValue(stopped)
  await advance(2000)
  expect(screen.getByText("Mobile service is stopped. Retry the connection.")).toBeVisible()
  await advance(5000)
  expect(screen.getByText("Mobile service is stopped. Retry the connection.")).toBeVisible()
  expect(screen.getByRole("button", { name: "Retry connection" })).toBeEnabled()
})

test("hides pairing and cancels pending warnings while disabled", async () => {
  host.status.mockResolvedValue(local)
  const { rerender } = render(<MobileSection />)
  await flush()
  await advance(4000)
  host.enabled.mockReturnValue(false)
  rerender(<MobileSection />)
  await advance(2000)
  expect(screen.getByText("Off. Paired phones will be kept.")).toBeVisible()
  expect(screen.queryByRole("button", { name: "Retry connection" })).toBeNull()
  host.enabled.mockReturnValue(true)
  rerender(<MobileSection />)
  expect(screen.getByText("Connecting…")).toBeVisible()
})

test("hides a pairing code immediately on relay loss and never revives an expired code", async () => {
  host.pair.mockResolvedValue({ deviceId: "u", code: "123456", expiresAt: Date.now() + 3000 })
  render(<MobileSection />)
  await flush()
  fireEvent.click(screen.getByRole("button", { name: "Show pairing QR code" }))
  await flush()
  expect(screen.getByText(/Expires in/)).toBeVisible()
  host.status.mockResolvedValue(offline)
  await advance(2000)
  expect(screen.queryByText(/Expires in/)).toBeNull()
  expect(screen.queryByText(/Scan Pairing QR Code/)).toBeNull()
  host.status.mockResolvedValue(ready)
  await advance(2000)
  expect(screen.getByText(/This pairing QR code has expired/)).toBeVisible()
  expect(host.pair).toHaveBeenCalledTimes(1)
})

test("shows simplified Chinese messages for local access, failure and recovery", async () => {
  await i18n.changeLanguage("zh-CN")
  try {
    host.status.mockResolvedValue(local)
    render(<MobileSection />)
    await flush()
    expect(screen.getByText("正在连接…")).toBeVisible()
    await advance(5000)
    expect(screen.getByText("当前仅支持局域网连接。")).toBeVisible()
    host.status.mockResolvedValue(offline)
    await advance(1000)
    expect(screen.getByText("连接异常，正在自动重试…")).toBeVisible()
    host.status.mockResolvedValue(ready)
    await advance(2000)
    expect(screen.getByText("已准备好，可使用手机扫码绑定。")).toBeVisible()
  } finally {
    cleanup()
    await i18n.changeLanguage("en")
  }
})
