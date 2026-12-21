/** Browser-fixture-only in-process chat double. It never starts Runtime or uses account credentials. */
import { createSession, type MessageItem } from "@alwith/module-chat/client"

import { client } from "@/lib/client"

/** Runs a reply at once and settles the client's promise with what it returned or threw. */
const settled = <T>(reply: () => T): Promise<T> => new Promise((resolve) => resolve(reply()))

export function installQuickChatFixture({
  cwd = "/tmp/browser-chat-fixture",
  reply = "浏览器聊天已连接。"
}: { cwd?: string; reply?: string } = {}) {
  client.session = (id) => {
    const session = client.state.sessions[id]
    if (!session) throw Error(`Unknown fixture conversation ${id}`)
    return session
  }
  client.holds = (id) => client.state.sessions[id] !== undefined
  client.connect = () =>
    settled(() => {
      client.store.setState({ connection: "ready" })
    })
  client.refreshProjectContext = () =>
    Promise.resolve({
      homeDirectory: cwd,
      codexChatDirectory: cwd,
      chatDirectory: cwd,
      projects: []
    })
  client.createQuickChat = () =>
    settled(() => {
      const id = `browser-fixture-${crypto.randomUUID()}`
      const session = { ...createSession(id, cwd), attached: true }
      client.store.setState((state) => ({
        sessions: { ...state.sessions, [id]: session },
        drafts: { ...state.drafts, [id]: true }
      }))
      return id
    })
  client.open = (id) =>
    settled(() => {
      if (!client.state.sessions[id]) throw Error("Unknown fixture conversation")
    })
  client.readInputConfig = (sessionId) => Promise.resolve({ sessionId, revision: 0, inputConfig: null })
  client.readRateLimits = () =>
    Promise.resolve({
      limitId: null,
      limitName: null,
      primary: null,
      secondary: null,
      credits: null,
      planType: null,
      spendControlReached: false,
      normalModelSlug: null,
      individualLimit: null,
      rateLimitReachedType: null
    })
  client.installedApps = () => Promise.resolve({ apps: [] })
  client.loadHistoryNavigation = () => Promise.resolve()
  client.close = (id: string) =>
    settled(() => {
      client.store.setState(({ sessions, drafts }) => {
        const { [id]: _session, ...remainingSessions } = sessions
        const { [id]: _draft, ...remainingDrafts } = drafts
        return { sessions: remainingSessions, drafts: remainingDrafts }
      })
    })
  client.stopSession = (id) =>
    settled(() => {
      client.store.setState((state) => {
        const session = state.sessions[id]
        const runStates = { ...state.runStates }
        delete runStates[id]
        return {
          runStates,
          sessions: { ...state.sessions, ...(session ? { [id]: { ...session, attached: false } } : {}) }
        }
      })
    })
  client.prompt = (id, content) =>
    settled(() => {
      const session = client.session(id)
      const messages: MessageItem[] = [
        { id: crypto.randomUUID(), kind: "user", content, at: 0, replayed: false, _meta: null, echo: null },
        {
          id: crypto.randomUUID(),
          kind: "assistant",
          content: [{ type: "text", text: reply }],
          at: 0,
          replayed: false,
          _meta: null,
          echo: null
        }
      ]
      client.store.setState((state) => {
        const { [id]: _draft, ...drafts } = state.drafts
        return { drafts, sessions: { ...state.sessions, [id]: { ...session, items: [...session.items, ...messages] } } }
      })
      return crypto.randomUUID()
    })
}
