import { expect, test, vi } from "bun:test"

import { nativeTurnId } from "@alwith/module-chat/client"
import { createFakeAgent, FakeHubPort } from "@alwith/module-chat/testing"

import { RemoteChatClient } from "../chat-window-client"
import { DesktopCodexClient } from "../desktop-client"

test("a turn removed by a rewind stops offering a fork", async () => {
  const fake = createFakeAgent()
  const client = new DesktopCodexClient(() => Promise.resolve(new FakeHubPort(() => fake.app)), {
    agentId: "codex",
    launch: { engine: "codex" }
  })
  const floating = new RemoteChatClient()
  const message = (messageId: string, text: string, turnId: string) => ({
    sessionUpdate: "user_message" as const,
    messageId,
    content: [{ type: "text" as const, text }],
    _meta: { codex: { turnId } }
  })
  try {
    await client.connect()
    const id = await client.newSession("/tmp")
    await fake.pushUpdate(id, message("first", "First message", "first-turn"))
    await fake.pushUpdate(id, message("original", "Original message", "old-turn"))
    await fake.pushUpdate(id, {
      sessionUpdate: "cursor_update",
      cursorId: "before:old-turn",
      capabilities: { fork: {}, rewind: {} },
      anchor: { type: "user_message", messageId: "original", position: "before" }
    })
    await vi.waitFor(() =>
      expect(client.state.sessions[id]?.items.map(nativeTurnId)).toEqual(["first-turn", "old-turn"])
    )
    expect(client.canForkAfterTurn(id, "old-turn")).toBe(true)
    floating.store.setState({ sessions: client.state.sessions })
    expect(floating.canForkAfterTurn(id, "old-turn")).toBe(true)

    await fake.pushUpdate(id, { sessionUpdate: "session_rewound", cursorId: "before:old-turn" })
    await fake.pushUpdate(id, message("replacement", "Edited message", "new-turn"))
    await vi.waitFor(() => expect(client.session(id).items.map(nativeTurnId)).toEqual(["first-turn", "new-turn"]))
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
