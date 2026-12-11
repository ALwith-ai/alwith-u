import { nativeTurnId } from "@alwith/module-chat/client"
import { createFakeAgent, FakeHubPort } from "@alwith/module-chat/testing"
import { expect, test, vi } from "vitest"

import { RemoteChatClient } from "../chat-window-client"
import { DesktopCodexClient } from "../desktop-client"

test("a replaced turn stops offering a fork while the old transcript is still on screen", async () => {
  const fake = createFakeAgent()
  const client = new DesktopCodexClient(() => Promise.resolve(new FakeHubPort(() => fake.app)), {
    agentId: "codex",
    launch: { engine: "codex" }
  })
  const floating = new RemoteChatClient()
  try {
    await client.connect()
    const id = await client.newSession("/tmp")
    await fake.pushUpdate(id, {
      sessionUpdate: "user_message",
      messageId: "original",
      content: [{ type: "text", text: "Original message" }],
      _meta: { codex: { turnId: "old-turn" } }
    })
    await vi.waitFor(() => expect(client.state.sessions[id]?.items.map(nativeTurnId)).toEqual(["old-turn"]))
    expect(client.canForkAfterTurn(id, "old-turn")).toBe(true)
    floating.store.setState({ sessions: client.state.sessions })
    expect(floating.canForkAfterTurn(id, "old-turn")).toBe(true)

    await fake.pushUpdate(id, {
      sessionUpdate: "user_message",
      messageId: "replacement",
      content: [{ type: "text", text: "Edited message" }],
      _meta: { codex: { turnId: "new-turn", replaces: "original" } }
    })
    await vi.waitFor(() => expect(client.session(id).items.map(nativeTurnId)).toEqual(["new-turn"]))
    expect(client.canForkAfterTurn(id, "old-turn")).toBe(false)
    expect(client.canForkAfterTurn(id, "new-turn")).toBe(true)
    floating.store.setState({ sessions: { [id]: client.session(id) } })
    expect(floating.canForkAfterTurn(id, "old-turn")).toBe(false)
    expect(floating.canForkAfterTurn(id, "new-turn")).toBe(true)
    floating.store.setState({ sessions: {} })
    expect(floating.canForkAfterTurn(id, "new-turn")).toBe(false)
  } finally {
    client.disconnect()
  }
})
