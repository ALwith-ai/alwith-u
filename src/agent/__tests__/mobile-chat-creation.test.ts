import { expect, test } from "bun:test"

import { CodexClient } from "@alwith/module-chat/client"
import { createFakeAgent, FakeHubPort } from "@alwith/module-chat/testing"

import { createMobileChat } from "@/features/mobile/create-chat"

test("creates an independent draft in the supplied Pocket directory and materializes it on first send", async () => {
  const fake = createFakeAgent()
  const hub = new FakeHubPort(() => fake.app)
  const client = new CodexClient(() => Promise.resolve(hub), { agentId: "codex", launch: { engine: "codex" } })
  try {
    await client.connect()
    const desktopID = await client.prepareDraft("main", undefined)
    const windows = { ...client.state.sessionWindows }
    const cwd = "/Users/test/Documents/ALwithPocket"
    const id = await createMobileChat(client, cwd, null)
    expect(id).not.toBe(desktopID)
    expect(client.session(id).cwd).toBe(cwd)
    expect(client.state.sessionWindows).toEqual(windows)
    expect(client.isDraft(id)).toBe(true)
    await client.prompt(id, [{ type: "text", text: "First message" }])
    expect(client.state.sessionList.find((row) => row.sessionId === id)?.projectId).toBeNull()
  } finally {
    client.disconnect()
  }
})
