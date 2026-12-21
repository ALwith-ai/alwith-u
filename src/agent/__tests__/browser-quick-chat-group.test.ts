import { expect, test, vi } from "bun:test"

import { CodexClient, sessionGroup } from "@alwith/module-chat/client"
import { createFakeAgent, FakeHubPort } from "@alwith/module-chat/testing"
import { invoke } from "@tauri-apps/api/core"

import { prepareBrowserChat } from "@/features/browser/quick-chat-session"
import { useBrowserQuickChat } from "@/features/browser/quick-chat-state"

const connection = vi.hoisted(() => ({ current: null as CodexClient | null }))
await vi.mock("@/lib/client", () => ({
  get client() {
    if (!connection.current) throw Error("Browser test client is not connected")
    return connection.current
  }
}))
await vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }))

test.each([false, true])(
  "browser creation stays in quick chats with a registered default directory (replace=%s)",
  async (replace) => {
    const fake = createFakeAgent()
    const port = new FakeHubPort(() => fake.app)
    const client = new CodexClient(() => Promise.resolve(port), {
      agentId: "codex",
      launch: { engine: "codex" }
    })
    connection.current = client
    const original = useBrowserQuickChat.getState()
    const requests = vi.spyOn(port, "acpRequest")
    try {
      await client.connect()
      const context = await client.refreshProjectContext(true)
      const registered = {
        ...context,
        projects: [
          {
            id: "alwith-project",
            name: "ALwith",
            roots: [{ path: context.chatDirectory }],
            metadata: {},
            createdAt: 0,
            updatedAt: 0,
            recencyAt: null
          }
        ]
      }
      vi.spyOn(client, "refreshProjectContext").mockResolvedValue(registered)
      useBrowserQuickChat.setState({ sessionId: null, cwd: null })
      if (replace) await prepareBrowserChat()
      const previous = useBrowserQuickChat.getState().sessionId
      const count = () =>
        client.state.sessionList.filter((entry) => sessionGroup(registered, entry).id === "quick-chats").length
      await client.listSessions({ reset: true })
      const initialCount = count()
      requests.mockClear()
      await prepareBrowserChat(replace)
      const { sessionId, cwd } = useBrowserQuickChat.getState()
      expect(sessionId).not.toBeNull()
      expect(sessionId).not.toBe(previous)
      expect(cwd).toBe(context.chatDirectory)
      const creation = requests.mock.calls.find((call) => call[1] === "session/new")?.[2]
      expect(creation).toMatchObject({
        cwd: context.chatDirectory,
        _meta: { codex: { projectId: null }, alwith: { inputMode: "chat", draft: true } }
      })
      if (previous !== null) {
        expect(client.state.sessions[previous]).toBeUndefined()
        expect(client.isDraft(previous)).toBe(false)
      }
      expect(client.isDraft(sessionId!)).toBe(true)
      expect(count()).toBe(initialCount)
      await client.listSessions({ reset: true })
      expect(count()).toBe(initialCount)
      await client.prompt(sessionId!, [{ type: "text", text: "hello" }])
      expect(client.isDraft(sessionId!)).toBe(false)
      expect(count()).toBe(initialCount + 1)
      const row = client.state.sessionList.find((entry) => entry.sessionId === sessionId)
      expect(row).toBeDefined()
      expect(row!.projectId).toBeNull()
      expect(sessionGroup(registered, row!).id).toBe("quick-chats")
      fake.listSessions.current = () => ({
        sessions: [{ sessionId: sessionId!, cwd: cwd!, _meta: { codex: { projectId: null } } }]
      })
      await client.listSessions({ reset: true })
      await client.listSessions({ reset: true })
      expect(count()).toBe(initialCount + 1)
      await prepareBrowserChat(true)
      expect(client.state.sessionList.filter((entry) => entry.sessionId === sessionId)).toHaveLength(1)
      expect(count()).toBe(initialCount + 1)
      expect(client.state.draftSessions).toEqual({})
      expect(invoke).toHaveBeenLastCalledWith("cef_browser_quick_chat", {
        sessionId: useBrowserQuickChat.getState().sessionId
      })
    } finally {
      client.disconnect()
      connection.current = null
      useBrowserQuickChat.setState(original, true)
      vi.restoreAllMocks()
      vi.clearAllMocks()
    }
  }
)
