import { beforeEach, expect, test, vi } from "bun:test"

const native = vi.hoisted(() => ({
  deviceContext: vi.fn(),
  browserContext: vi.fn(),
  tauri: vi.fn(() => true)
}))

await vi.mock("@tauri-apps/api/core", () => ({ isTauri: native.tauri }))
await vi.mock("@/features/drive/session-context", () => ({
  driveSessionContext: () => Promise.resolve({ mcpServers: [], appendSystemPrompt: "Workspace knowledge" })
}))
await vi.mock("@/features/web-automation/session-context", () => ({ browserSessionContext: native.browserContext }))
await vi.mock("@/features/device/session-context", () => ({ deviceSessionContext: native.deviceContext }))

import { hostSessionContext } from "../session-context"

beforeEach(() => {
  vi.clearAllMocks()
  native.tauri.mockReturnValue(true)
  native.deviceContext.mockResolvedValue({ mcpServers: [], appendSystemPrompt: "Use device_control" })
  native.browserContext.mockResolvedValue({ mcpServers: [], appendSystemPrompt: "Use browser tools" })
})

test("new, resumed and forked conversations use computer application tools without a dedicated transport", async () => {
  for (const operation of [
    { kind: "new" },
    { kind: "resume", sessionId: "history" },
    { kind: "fork", sourceSessionId: "history" }
  ] as const) {
    const context = await hostSessionContext("/project", operation)
    expect(context.mcpServers).toEqual([])
    expect(context.bind).toBeUndefined()
    expect(context.appendSystemPrompt).toContain("Workspace knowledge")
    expect(context.appendSystemPrompt).toContain("Use device_control")
    expect(context.appendSystemPrompt).toContain("Use the computer_* application tools")
    expect(context.appendSystemPrompt).toContain("include_screenshot: false explicitly when")
    expect(context.appendSystemPrompt).toContain("include_text: false when supported")
    expect(context.appendSystemPrompt).toContain("Coordinate input requires a fresh screenshot for the current target")
    expect(context.appendSystemPrompt).toContain("verify_value: true when supported")
    expect(context.appendSystemPrompt).toContain("Observe separately when you need to confirm navigation or saving")
    expect(context.appendSystemPrompt).toContain("Refresh after navigation, layout changes, dialogs or a tool error")
    expect(context.appendSystemPrompt).toContain("group predictable desktop actions in one exec")
    expect(context.appendSystemPrompt).toContain("structuredContent.dispatch.verified")
    expect(context.appendSystemPrompt).toContain("structuredContent.state_refresh_required")
    expect(context.appendSystemPrompt).toContain("observe without repeating the click")
    expect(context.appendSystemPrompt).toContain("Stop on errors, unexpected changes or uncertain dispatch")
    expect(context.appendSystemPrompt).toContain("In the same exec, observe the outcome")
    expect(context.appendSystemPrompt).toContain("reobserve in a bounded loop")
  }
})

test("browser previews keep workspace context without attaching native tools", async () => {
  native.tauri.mockReturnValue(false)
  const context = await hostSessionContext("/project", { kind: "new" })
  expect(context.appendSystemPrompt).toBe("Workspace knowledge")
  expect(native.deviceContext).not.toHaveBeenCalled()
  expect(native.browserContext).not.toHaveBeenCalled()
})
