import { expect, test, vi } from "bun:test"

import type * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable"
import { RequestError } from "@agentclientprotocol/sdk/experimental/v2/unstable"
import { CodexClient } from "@alwith/module-chat/client"
import { createFakeAgent, FakeHubPort } from "@alwith/module-chat/testing"
import { commands as computer } from "@alwith/module-computer/commands"
import type { EventCallback, EventName } from "@tauri-apps/api/event"

import {
  computerPreviewSessions,
  floatingComputerPreviewSessions,
  floatingPendingComputerCalls,
  syncComputerPreviewRuns,
  trackComputerCall
} from "@/features/computer/pending-calls"

import * as backgroundErrors from "../background-errors"
import { type ChatEvents, RemoteChatClient, serveChatClient } from "../chat-window-client"
import { DesktopCodexClient } from "../desktop-client"

const initialFiles = vi.hoisted(() => vi.fn())
await vi.mock("../initial-file-results", () => ({ initialFileResults: initialFiles }))
const inputModes = vi.hoisted(() => ({ delete: vi.fn<(id: string) => Promise<void>>() }))
await vi.mock("@/features/chat/composer/input-mode-config", () => ({ deleteSessionInputMode: inputModes.delete }))

test("floating cancellation provenance is assigned by the receiving surface", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const cancel = vi.spyOn(owner, "cancel").mockResolvedValue()
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    await remote.cancel("explicit-target", "mobile")
    expect(cancel).toHaveBeenCalledWith("explicit-target", "floating-chat")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
    cancel.mockRestore()
  }
})

test("floating chat keeps computer previews between calls and receives turn completion", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  const response = Promise.withResolvers<void>()
  computerPreviewSessions.setState([], true)
  const call = trackComputerCall("computer-session", () => response.promise)
  try {
    await remote.connect()
    expect(floatingPendingComputerCalls.getState()).toEqual(["computer-session"])
    expect(floatingComputerPreviewSessions.getState()).toEqual(["computer-session"])
    response.resolve()
    await call
    await vi.waitFor(() => expect(floatingPendingComputerCalls.getState()).toEqual([]))
    expect(floatingComputerPreviewSessions.getState()).toEqual(["computer-session"])
    syncComputerPreviewRuns({})
    await vi.waitFor(() => expect(floatingComputerPreviewSessions.getState()).toEqual([]))
  } finally {
    response.resolve()
    await call
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("stopping computer use from floating chat dismisses only its preview in both windows", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const stopNative = vi.spyOn(computer, "stopSession").mockResolvedValue(null)
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await trackComputerCall("target", async () => {})
    await trackComputerCall("other", async () => {})
    await remote.connect()
    expect(floatingComputerPreviewSessions.getState()).toEqual(["target", "other"])
    await remote.stopComputerPreview("target")
    expect(stopNative).toHaveBeenCalledExactlyOnceWith("target")
    expect(computerPreviewSessions.getState()).toEqual(["other"])
    expect(floatingComputerPreviewSessions.getState()).toEqual(["other"])
  } finally {
    syncComputerPreviewRuns({})
    remote.disconnect()
    stop()
    owner.disconnect()
    stopNative.mockRestore()
  }
})

test("floating authentication recovery logs in through main and reopens the same conversation", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  fake.resumeResponse.current = () => Promise.reject(RequestError.authRequired())
  fake.app.onRequest("auth/login", () => {
    fake.resumeResponse.current = null
    return {}
  })
  try {
    await remote.connect()
    const id = await remote.newSession("/tmp/recovery")
    await remote.stopSession(id)
    await remote.open(id, "/tmp/recovery")
    expect(remote.session(id).error?.error?.code).toBe(-32000)
    await remote.login("chat-gpt")
    await remote.open(id, "/tmp/recovery")
    expect(remote.session(id).attached).toBe(true)
    expect(remote.session(id).error).toBeNull()
    expect(owner.state.sessionWindows[id]).toBe("chat")
    expect(port.started).toEqual(["codex"])
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating model recovery automatically resumes only the requested original session", async () => {
  const fake = createFakeAgent()
  fake.persistedModels.set("removed", "gateway:removed:model")
  const port = new FakeHubPort(() => fake.app)
  const configured = "gateway:deepseek:configured-model"
  fake.gateways.set("deepseek", {
    providerId: "openai",
    apiType: "openai",
    baseUrl: "https://gateway.test/v1",
    _meta: { codex: { id: "deepseek", mode: "catalog" }, alwith: { models: [{ id: configured }] } }
  })
  const owner = new CodexClient(() => Promise.resolve(port), {
    agentId: "codex",
    launch: { engine: "codex" },
    resolveModel: (model) => Promise.resolve(model ?? configured)
  })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  const resume = vi.spyOn(owner, "resumeModel")
  try {
    await remote.connect()
    const draft = await remote.prepareDraft("chat", "/tmp/original")
    await remote.discardDraft(draft)
    await remote.open("removed", "/tmp/original")
    expect(remote.state.modelRecovery.removed).toBeUndefined()
    expect(remote.state.nativeModels).toEqual(owner.state.nativeModels)
    expect(remote.session("removed").items).toHaveLength(2)
    expect(resume).not.toHaveBeenCalled()
    expect(fake.modelHints.get("removed")).toBe(configured)
    expect(remote.state.modelRecovery.removed).toBeUndefined()
    expect(remote.session("removed")).toMatchObject({ attached: true, readOnly: false })
    expect(port.started).toEqual(["codex"])
  } finally {
    resume.mockRestore()
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating composer loads apps through its main owner and preserves failures", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  const apps = vi.spyOn(owner, "installedApps").mockResolvedValue({ apps: [] })
  try {
    await remote.connect()
    expect(await remote.installedApps()).toEqual({ apps: [] })
    expect(apps).toHaveBeenLastCalledWith()
    const params = { threadId: "thread-apps", forceRefresh: true }
    expect(await remote.installedApps(params)).toEqual({ apps: [] })
    expect(apps).toHaveBeenLastCalledWith(params)
    apps.mockRejectedValueOnce(new Error("Apps unavailable"))
    await expect(remote.installedApps()).rejects.toThrow("Apps unavailable")
    expect(await remote.installedApps()).toEqual({ apps: [] })
  } finally {
    apps.mockRestore()
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("U excludes account-only app entries in both main and floating composers", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new DesktopCodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  const names = ["Pets", "Pages", "Space", "Pages / Space", "chatgpt_space", "Figma", "Sites", "My Pets Project"]
  const apps = vi.spyOn(CodexClient.prototype, "installedApps").mockResolvedValue({
    apps: names.map((runtimeName, index) => ({ id: `app-${index}`, runtimeName, enabled: true, callable: true }))
  })
  try {
    await remote.connect()
    const params = { threadId: "thread-apps", forceRefresh: true }
    const main = await owner.installedApps(params)
    expect(main.apps.map((app) => app.runtimeName)).toEqual(["Figma", "Sites", "My Pets Project"])
    expect(apps).toHaveBeenLastCalledWith(params)
    expect(await remote.installedApps(params)).toEqual(main)
    apps.mockRejectedValueOnce(new Error("Apps unavailable"))
    await expect(owner.installedApps()).rejects.toThrow("Apps unavailable")
  } finally {
    apps.mockRestore()
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test.each(["//?/C:/YUP Drive/项目", String.raw`//?/C:\YUP Drive\项目`])(
  "restores native Windows separators for chat creation and resume from %s",
  async (cwd) => {
    const fake = createFakeAgent()
    const port = new FakeHubPort(() => fake.app)
    const owner = new DesktopCodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
    const transport = eventBus()
    const stop = await serveChatClient(owner, transport)
    const remote = new RemoteChatClient(transport)
    const expected = String.raw`\\?\C:\YUP Drive\项目`
    try {
      await remote.connect()
      const draft = await owner.prepareDraft("main", cwd)
      expect(owner.session(draft).cwd).toBe(expected)
      await owner.discardDraft("main")

      const id = await remote.newSession(cwd)
      expect(owner.session(id).cwd).toBe(expected)
      await remote.stopSession(id)
      await remote.open(id, cwd)
      expect(owner.session(id)).toMatchObject({ attached: true, cwd: expected })
    } finally {
      remote.disconnect()
      stop()
      owner.disconnect()
    }
  }
)

test("floating draft refreshes project context through its connected main owner", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  const refresh = vi.spyOn(owner, "refreshProjectContext")
  try {
    await remote.connect()
    expect(remote.state.connection).toBe("ready")
    const context = await remote.refreshProjectContext(true)
    expect(refresh).toHaveBeenLastCalledWith(true)
    expect(context.chatDirectory).toBe("/Users/mac/Documents/ALwith")
    expect(remote.state.projectContext).toEqual(owner.state.projectContext)
    const id = await remote.prepareDraft("chat", undefined, null, false, "chat", undefined)
    expect(remote.session(id).cwd).toBe(context.chatDirectory)
    expect(owner.state.draftSessions[id]).toBe("chat")
    const created = await remote.newSession()
    expect(remote.session(created).cwd).toBe(context.chatDirectory)
    refresh.mockRejectedValueOnce(new Error("Cannot read project context"))
    await expect(remote.refreshProjectContext(true)).rejects.toThrow("Cannot read project context")
    expect(remote.state.connection).toBe("ready")
    expect((await remote.refreshProjectContext()).chatDirectory).toBe(context.chatDirectory)
    expect(refresh).toHaveBeenLastCalledWith()
  } finally {
    refresh.mockRestore()
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("JSON forwarding preserves optional arguments, explicit nulls, false and nested prompt metadata", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const prepare = vi.spyOn(owner, "prepareDraft").mockResolvedValue("draft")
    await remote.prepareDraft("chat", undefined, undefined, undefined, undefined, undefined)
    expect(prepare).toHaveBeenLastCalledWith("chat", undefined, undefined, undefined, undefined, undefined)
    await remote.prepareDraft("chat", "/tmp/project", null, false, "chat", "project")
    expect(prepare).toHaveBeenLastCalledWith("chat", "/tmp/project", null, false, "chat", "project")

    const fork = vi.spyOn(owner, "fork").mockResolvedValue("fork")
    await remote.fork("session", "/tmp/project", undefined)
    expect(fork).toHaveBeenCalledWith("session", "/tmp/project", undefined)

    const prompt = vi.spyOn(owner, "prompt").mockResolvedValue("receipt")
    await remote.prompt("session", [], undefined)
    expect(prompt).toHaveBeenLastCalledWith("session", [], undefined)
    const options = { meta: { alwith: { inputMode: null, enabled: false, text: "", count: 0 } } }
    await remote.prompt("session", [{ type: "text", text: "Hello" }], options)
    expect(prompt).toHaveBeenLastCalledWith("session", [{ type: "text", text: "Hello" }], options)

    const list = vi.spyOn(owner, "listSessions").mockResolvedValue(undefined)
    await remote.listSessions(undefined)
    expect(list).toHaveBeenLastCalledWith(undefined)
    await remote.listSessions()
    expect(list).toHaveBeenLastCalledWith()

    const quick = vi.spyOn(owner, "createQuickChat").mockResolvedValue("quick")
    await remote.createQuickChat(undefined)
    expect(quick).toHaveBeenCalledWith(undefined)
    const project = vi.spyOn(owner, "createProjectChat").mockResolvedValue("project")
    await remote.createProjectChat("project", "/tmp/project", undefined)
    expect(project).toHaveBeenCalledWith("project", "/tmp/project", undefined)

    const apps = vi.spyOn(owner, "installedApps").mockResolvedValue({ apps: [] })
    await remote.installedApps(undefined)
    expect(apps).toHaveBeenCalledWith(undefined)

    const config = vi.spyOn(owner, "setConfig").mockResolvedValue(undefined)
    await remote.setConfig("session", "enabled", false)
    expect(config).toHaveBeenCalledWith("session", "enabled", false, "chat")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating opens preserve explicit request options without moving an independent session into its slot", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const id = await owner.newSession("/tmp/independent")
    const open = vi.spyOn(owner, "open")
    const options = { systemPrompt: "Keep the explicit context", meta: { alwith: { context: null } } }
    await remote.open(id, "/tmp/independent", options)
    expect(open).toHaveBeenLastCalledWith(id, "/tmp/independent", options)
    expect(owner.state.sessionWindows[id]).toBe("main")
    await remote.open(id, "/tmp/independent")
    expect(open).toHaveBeenLastCalledWith(id, "/tmp/independent", "chat")
    expect(owner.state.sessionWindows[id]).toBe("chat")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating archived-list requests forward pagination options to the main owner", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const list = vi.spyOn(owner, "listArchived").mockResolvedValue(undefined)
    await remote.listArchived({ reset: true })
    expect(list).toHaveBeenLastCalledWith({ reset: true })
    await remote.listArchived(undefined)
    expect(list).toHaveBeenLastCalledWith(undefined)
    await remote.listArchived()
    expect(list).toHaveBeenLastCalledWith()
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating file completion delegates both empty and typed queries to the main owner", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new DesktopCodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  const file = {
    root: "/selected-project",
    path: "中文 #1.txt",
    file_name: "中文 #1.txt",
    match_type: "file",
    score: 0,
    indices: null
  }
  initialFiles.mockResolvedValue([file])
  try {
    await remote.connect()
    expect(
      await remote.fuzzyFileSearch({ query: "", roots: ["/selected-project"], cancellationToken: null })
    ).toEqual<unknown>({
      files: [file]
    })
    expect(initialFiles).toHaveBeenCalledWith("/selected-project", "")
    expect(fake.fileSearches).toEqual([])
    expect(
      (await remote.fuzzyFileSearch({ query: "client", roots: ["/selected-project"], cancellationToken: null })).files
    ).toMatchObject([{ root: "/selected-project", path: "中文 #1.txt" }])
    expect(initialFiles).toHaveBeenCalledWith("/selected-project", "client")
    expect(fake.fileSearches).toEqual([])
  } finally {
    initialFiles.mockReset()
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

function eventBus(): ChatEvents {
  const handlers = new Map<string, Set<EventCallback<unknown>>>()
  return {
    listen: async <T>(name: EventName, callback: EventCallback<T>) => {
      await Promise.resolve()
      const bucket = handlers.get(name) ?? new Set()
      handlers.set(name, bucket)
      bucket.add(callback as EventCallback<unknown>)
      return () => {
        bucket.delete(callback as EventCallback<unknown>)
      }
    },
    emitTo: (_target, event, payload) => {
      return Promise.try(() => {
        for (const callback of handlers.get(event) ?? []) callback(structuredClone({ event, id: 0, payload }))
      })
    }
  }
}

test("floating pagination forwards the session id and receives older messages from its owner", async () => {
  const fake = createFakeAgent()
  const requests: Array<Record<string, unknown>> = []
  fake.historyResponse.current = (params) => {
    requests.push(params)
    const older = params.cursor === "older"
    return {
      sessionId: params.sessionId,
      consistency: "live",
      revision: null,
      nextCursor: older ? null : "older",
      complete: older,
      turns: [
        {
          turnId: older ? "old" : "new",
          itemsView: "full",
          updates: [
            {
              sessionUpdate: "user_message",
              messageId: older ? "old" : "new",
              content: [{ type: "text", text: older ? "earlier" : "latest" }]
            }
          ]
        }
      ]
    }
  }
  let targetReads = 0
  fake.app.onRequest(
    "_codex/session_history_items",
    (value) => value as { sessionId: string; turnId: string },
    ({ params }) => {
      expect(params).toMatchObject({ sessionId: "h1", turnId: "distant" })
      targetReads++
      return {
        sessionId: params.sessionId,
        consistency: "live",
        revision: null,
        nextCursor: null,
        complete: true,
        items: [
          {
            turnId: params.turnId,
            itemId: "distant",
            updates: [
              { sessionUpdate: "user_message", messageId: "distant", content: [{ type: "text", text: "distant" }] }
            ]
          }
        ]
      }
    }
  )
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    await remote.open("h1", "/tmp/one")
    expect(remote.state.historyPages.h1.cursor).toBe("older")
    await remote.loadOlderHistory("h1")
    expect(requests.map((request) => request.sessionId)).toEqual(["h1", "h1"])
    expect(remote.session("h1").items.map((item) => item.id)).toEqual(["old", "new"])
    expect(remote.state.historyPages.h1).toEqual({ cursor: null, loading: false, error: null })
    fake.historyResponse.current = (params) => ({
      sessionId: params.sessionId,
      consistency: "live",
      revision: null,
      nextCursor: null,
      complete: true,
      turns: ["new", "old", "distant"].map((turnId) => ({ turnId, itemsView: "summary", updates: [] }))
    })
    await remote.loadHistoryNavigation("h1")
    expect(remote.state.historyNavigation.h1.turns.map((turn) => turn.turnId)).toEqual(["distant", "old", "new"])
    await remote.previewHistoryTurn("h1", "distant")
    expect(remote.state.historyNavigation.h1.previews.distant.state).toBe("loaded")
    expect(remote.session("h1").items).toHaveLength(2)
    await remote.loadHistoryTurn("h1", "distant")
    expect(targetReads).toBe(2)
    expect(remote.session("h1").items.map((item) => item.id)).toEqual(["distant", "old", "new"])
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("a slow floating window coalesces queued projections to the latest state", async () => {
  const fake = createFakeAgent()
  const owner = new CodexClient(() => Promise.try(() => new FakeHubPort(() => fake.app)), {
    agentId: "codex",
    launch: { engine: "codex" }
  })
  const bus = eventBus()
  let release: (() => void) | null = null
  let slow = false
  let deliveries = 0
  const transport: ChatEvents = {
    ...bus,
    emitTo: async (target, event, payload) => {
      if (event === "chat:client-state") {
        deliveries++
        if (slow) {
          slow = false
          await new Promise<void>((resolve) => {
            release = resolve
          })
        }
      }
      await bus.emitTo(target, event, payload)
    }
  }
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const before = deliveries
    slow = true
    owner.store.setState({ connectionError: "first" })
    await vi.waitFor(() => expect(release).not.toBeNull())
    for (let index = 0; index < 100; index++) owner.store.setState({ connectionError: `latest-${index}` })
    const unblock = release as unknown as () => void
    unblock()
    await vi.waitFor(() => expect(remote.state.connectionError).toBe("latest-99"))
    expect(deliveries - before).toBe(2)
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test.each([
  { acknowledge: false, closeHost: false },
  { acknowledge: true, closeHost: false },
  { acknowledge: true, closeHost: true }
])(
  "floating compaction before the prompt receipt: $acknowledge / host closes: $closeHost",
  async ({ acknowledge, closeHost }) => {
    const fake = createFakeAgent()
    const owner = new CodexClient(() => Promise.resolve(new FakeHubPort(() => fake.app)), {
      agentId: "codex",
      launch: { engine: "codex" }
    })
    const bus = eventBus()
    const transport: ChatEvents = {
      ...bus,
      emitTo: async (target, event, payload) => {
        // Version 26.12.5 has no transport receipt; preserve that case as the regression reproducer.
        if (!acknowledge && event === "chat:client-received") return
        await bus.emitTo(target, event, payload)
      }
    }
    const stop = await serveChatClient(owner, transport)
    const remote = new RemoteChatClient(transport)
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const log = vi.spyOn(backgroundErrors, "logBackgroundError").mockImplementation(() => {})
    const prompt = vi.spyOn(owner, "prompt").mockImplementation(async (sessionId) => {
      await fake.pushUpdate(sessionId, {
        sessionUpdate: "compaction_update",
        compactionId: "compact-before-insert",
        status: "in_progress"
      })
      started.resolve()
      await finish.promise
      await fake.pushUpdate(sessionId, {
        sessionUpdate: "compaction_update",
        compactionId: "compact-before-insert",
        status: "completed"
      })
      return "after-compaction"
    })
    let sending: Promise<unknown> | undefined
    try {
      await remote.connect()
      const id = await remote.newSession("/tmp/compacting-chat")
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
      let settled = false
      sending = remote.prompt(id, [{ type: "text", text: "Continue after compaction" }]).then(
        (result) => {
          settled = true
          return result
        },
        (error: unknown) => {
          settled = true
          return error
        }
      )
      await vi.advanceTimersByTimeAsync(0)
      await Promise.race([
        started.promise,
        sending.then((result) => {
          throw new Error(`Prompt settled before compaction: ${String(result)}`)
        })
      ])
      await vi.advanceTimersByTimeAsync(180_000)
      expect(remote.session(id).items).toEqual<unknown>(
        expect.arrayContaining([expect.objectContaining({ kind: "compaction", status: "in_progress" })])
      )
      if (!acknowledge) {
        expect(settled).toBe(true)
        await expect(sending).resolves.toMatchObject({
          message: "Main window did not answer the chat request (prompt)"
        })
        expect(log).toHaveBeenCalledWith("chat-window/request-timeout", expect.objectContaining({ method: "prompt" }))
      } else if (closeHost) {
        expect(settled).toBe(false)
        expect(log).not.toHaveBeenCalled()
        stop()
        await expect(sending).resolves.toMatchObject({ message: "Chat window disconnected" })
      } else {
        expect(settled).toBe(false)
        expect(log).not.toHaveBeenCalled()
        finish.resolve()
        await expect(sending).resolves.toBe("after-compaction")
      }
    } finally {
      finish.resolve()
      await sending
      remote.disconnect()
      stop()
      owner.disconnect()
      prompt.mockRestore()
      log.mockRestore()
      vi.useRealTimers()
    }
  }
)

test("an unanswered floating request records its method and request identity", async () => {
  vi.useFakeTimers()
  const log = vi.spyOn(backgroundErrors, "logBackgroundError").mockImplementation(() => {})
  const remote = new RemoteChatClient(eventBus())
  try {
    const result = remote.connect().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(120_000)
    const error = await result
    expect(error).toMatchObject({
      message: "Main window did not answer the chat request (connect)",
      method: "connect",
      data: { requestId: expect.any(String) as string, timeoutMs: 120_000 }
    })
    expect(log).toHaveBeenCalledWith("chat-window/request-timeout", error)
  } finally {
    remote.disconnect()
    log.mockRestore()
    vi.useRealTimers()
  }
})

test("floating replies do not wait for unrelated main-window updates to stop", async () => {
  const fake = createFakeAgent()
  const owner = new CodexClient(() => Promise.resolve(new FakeHubPort(() => fake.app)), {
    agentId: "codex",
    launch: { engine: "codex" }
  })
  const bus = eventBus()
  const nextDelivery = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let streaming = false
  let deliveries = 0
  const transport: ChatEvents = {
    ...bus,
    emitTo: async (target, event, payload) => {
      await bus.emitTo(target, event, payload)
      if (event === "chat:client-state" && streaming) {
        owner.store.setState({ sessionList: [...owner.state.sessionList] })
        if (++deliveries === 2) {
          nextDelivery.resolve()
          await release.promise
        }
      }
    }
  }
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  let request: Promise<unknown> | undefined
  try {
    await remote.connect()
    streaming = true
    let answered = false
    request = remote.readRateLimits().then(() => {
      answered = true
    })
    await nextDelivery.promise
    await vi.waitFor(() => expect(answered).toBe(true), { timeout: 500 })
  } finally {
    streaming = false
    release.resolve()
    await request
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating fork sends the source and turn to the owner and receives the new session", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const source = await remote.newSession("/tmp/floating")
    await fake.turns(source, ["turn-1", "turn-2"])
    await vi.waitFor(() => expect(owner.session(source).items).toHaveLength(2))
    const child = await remote.fork(source, "/tmp/floating", "turn-1")
    // After turn-1 is the standard cursor before the turn that follows it.
    expect(fake.forks[0]).toMatchObject({ sessionId: source, cursorId: "before:turn-2" })
    expect(remote.state.sessionList.find((sessionRow) => sessionRow.sessionId === child)?.forkedFromId).toBe(source)
    expect(remote.session(child).attached).toBe(true)
    expect(remote.state.forkOrigins[child]).toEqual({ sourceId: source, boundaryTurnId: "turn-1" })
    expect((await remote.readSessionSummary(source))?.sessionId).toBe(source)
    expect(port.started).toEqual(["codex"])
    await remote.stopSession(source)
    expect(owner.state.sessions[source]?.attached).toBe(false)
    expect(remote.state.sessions[source]?.attached).toBe(false)
    expect(owner.session(child).attached).toBe(true)
    expect((await port.agents()).map((agent) => agent.agentId)).toEqual(["codex"])
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("chat window operates the existing client without starting or attaching a second agent", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const events = eventBus()
  const stop = await serveChatClient(owner, events)
  const remote = new RemoteChatClient(events)
  try {
    await remote.connect()
    const id = await remote.newSession("/tmp/chat-window")
    expect(remote.state.sessions[id].cwd).toBe("/tmp/chat-window")
    await remote.open(id, "/tmp/chat-window")
    await remote.prompt(id, [{ type: "text", text: "hello" }])
    expect(owner.session(id).items.length).toBeGreaterThan(0)
    expect(remote.state.sessions[id].items).toEqual(owner.session(id).items)
    expect(port.started).toEqual(["codex"])
    expect(port.attached).toEqual([])
    remote.disconnect()
    expect(owner.state.connection).toBe("ready")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("the bridge returns operation errors and disconnect rejects pending calls", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const events = eventBus()
  const stop = await serveChatClient(owner, events)
  const remote = new RemoteChatClient(events)
  try {
    await remote.connect()
    const id = await remote.newSession("/tmp/chat-window")
    await expect(remote.prompt(id, [])).rejects.toThrow("Enter a message")
    vi.spyOn(owner, "open").mockRejectedValueOnce({ code: -32603, message: "Session could not be loaded" })
    await expect(remote.open(id, "/tmp/chat-window")).rejects.toMatchObject({
      message: "Session could not be loaded",
      code: -32603
    })
    stop()
    const pending = remote.readRateLimits()
    remote.disconnect()
    await expect(pending).rejects.toThrow("Chat window disconnected")
  } finally {
    remote.disconnect()
    owner.disconnect()
  }
})

test("floating rename and delete target only the explicit session and synchronize both windows", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new DesktopCodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  inputModes.delete.mockReset().mockImplementation((id) => {
    expect(fake.deleted.has(id)).toBe(true)
    return Promise.resolve()
  })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const floatingId = await remote.newSession("/tmp/floating-project")
    const mainId = await owner.newSession("/tmp/main-project")
    await remote.renameSession(floatingId, "Renamed floating chat")
    expect(fake.renamed.get(floatingId)).toBe("Renamed floating chat")
    expect(fake.renamed.has(mainId)).toBe(false)
    expect(owner.session(floatingId).title).toBe("Renamed floating chat")
    expect(remote.session(floatingId).title).toBe("Renamed floating chat")
    await remote.delete(floatingId)
    expect(inputModes.delete).toHaveBeenCalledExactlyOnceWith(floatingId)
    expect(fake.deleted.has(floatingId)).toBe(true)
    expect(fake.deleted.has(mainId)).toBe(false)
    expect(owner.state.sessions[floatingId]).toBeUndefined()
    expect(remote.state.sessions[floatingId]).toBeUndefined()
    expect(remote.session(mainId)).toEqual(owner.session(mainId))
    expect(port.started).toEqual(["codex"])
  } finally {
    inputModes.delete.mockReset()
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("a failed conversation deletion preserves its input mode preference", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new DesktopCodexClient(() => Promise.resolve(port), {
    agentId: "codex",
    launch: { engine: "codex" },
    revokeSessionAccess: () => Promise.reject(new Error("Conversation deletion failed"))
  })
  inputModes.delete.mockReset()
  try {
    await owner.connect()
    const id = await owner.newSession("/tmp/main-project")
    await expect(owner.delete(id)).rejects.toThrow("Conversation deletion failed")
    expect(inputModes.delete).not.toHaveBeenCalled()
    expect(owner.state.sessions[id]).toBeDefined()
  } finally {
    owner.disconnect()
  }
})

test("an already initialized window reconnects the owner after Runtime disconnect", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    owner.disconnect()
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    await remote.connect()
    expect(owner.state.connection).toBe("ready")
    expect(remote.state.connection).toBe("ready")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("an existing floating client reconnects after its main window bridge is replaced", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  let stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const id = await remote.newSession("/tmp/floating-reconnect")
    stop()
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    expect(remote.state.connection).toBe("disconnected")
    stop = await serveChatClient(owner, transport)
    await remote.connect()
    expect(remote.state.connection).toBe("ready")
    expect(remote.session(id).cwd).toBe("/tmp/floating-reconnect")
    expect(port.started).toEqual(["codex"])
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("a disposed StrictMode initialization cannot disconnect its replacement", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    const old = remote.connect()
    remote.disconnect()
    const current = remote.connect()
    await expect(old).rejects.toThrow("disconnected")
    await current
    expect(remote.state.connection).toBe("ready")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("a failed state delivery is reported and later updates restore a full snapshot", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const bus = eventBus()
  let failNext = false
  const errors: unknown[] = []
  const transport: ChatEvents = {
    ...bus,
    emitTo: async (target, event, payload) => {
      if (event === "chat:client-state" && failNext) {
        failNext = false
        throw new Error("delivery failed")
      }
      await bus.emitTo(target, event, payload)
    }
  }
  const stop = await serveChatClient(owner, transport, (error) => errors.push(error))
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    failNext = true
    owner.store.setState({ connectionError: "test failure" })
    // Drain the delivery queue, then trigger a distinct update without changing the lost field.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(errors).toHaveLength(1)
    expect(remote.state.connectionError).not.toBe("test failure")
    const id = await remote.newSession("/tmp/recovery")
    expect(remote.state.connectionError).toBe("test failure")
    expect(remote.session(id)).toEqual(owner.session(id))
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("draft handoff keeps its model and only the new owner can discard it", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const id = await owner.prepareDraft("main", "/tmp/draft-handoff")
    await owner.setConfig(id, "model", "chosen-model")
    await remote.transferDraft(id, "chat")
    await owner.discardDraft("main")
    expect(remote.state.draftSessions[id]).toBe("chat")
    expect(await remote.prepareDraft("chat", "/tmp/draft-handoff")).toBe(id)
    expect(remote.session(id).configOptions[0]?.currentValue).toBe("chosen-model")
    await remote.discardDraft("chat")
    expect(fake.deleted.has(id)).toBe(true)
    expect(owner.state.sessions[id]).toBeUndefined()
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

const codexModel = "gpt-6-astra"
const deepseekModel = "gateway:deepseek:deepseek-flash"

test("floating model selection does not override restored sessions", async () => {
  const f = await providerWindows()
  try {
    f.owner.setModelSelections({ main: codexModel, chat: codexModel })
    const choices: unknown[] = []
    f.owner.onConfirmedModel((...args) => choices.push(args))
    const draft = await f.remote.prepareDraft("chat", "/tmp/floating-choice")
    await f.remote.setConfig(draft, "model", deepseekModel)
    await f.owner.open("h1", "/tmp/main-restore")
    await f.remote.open("h2", "/tmp/floating-restore")
    expect(f.fake.modelHints.get("h1")).toBeNull()
    expect(f.fake.modelHints.get("h2")).toBeNull()
    expect(choices).toEqual([["chat", deepseekModel]])
  } finally {
    f.dispose()
  }
})

function providerOptions(model: string | null): acp.SessionConfigOption[] {
  return [
    {
      configId: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: model ?? codexModel,
      options: [
        { groupId: "chatgpt", name: "ChatGPT", options: [{ value: codexModel, name: "GPT-6-Astra" }] },
        { groupId: "deepseek", name: "DeepSeek", options: [{ value: deepseekModel, name: "DeepSeek-Flash" }] }
      ]
    }
  ]
}

async function providerWindows() {
  const fake = createFakeAgent()
  // Match the adapter's catalog response, including the provider-qualified model ID.
  fake.sessionOptions.current = providerOptions
  const port = new FakeHubPort(() => fake.app)
  const requests = vi.spyOn(port, "acpRequest")
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  await remote.connect()
  return {
    fake,
    port,
    requests,
    owner,
    remote,
    dispose() {
      remote.disconnect()
      stop()
      owner.disconnect()
      requests.mockRestore()
    }
  }
}

for (const surface of ["main", "chat"] as const) {
  test(`${surface} switches Codex to DeepSeek and back without changing the other window's session`, async () => {
    const f = await providerWindows()
    try {
      const window = surface === "main" ? f.owner : f.remote
      const id = await window.newSession("/tmp/provider-target")
      const other = await f.owner.newSession("/tmp/provider-other")
      const seen: unknown[] = []
      f.owner.onSessionModel((...change) => seen.push(change))
      for (const model of [deepseekModel, codexModel]) {
        await window.setConfig(id, "model", model)
        expect(f.fake.configChanges.at(-1)).toBe(model)
        expect(f.owner.session(id).configOptions[0]?.currentValue).toBe(model)
        expect(f.remote.session(id).configOptions[0]?.currentValue).toBe(model)
        expect(f.owner.session(other).configOptions[0]?.currentValue).toBe(codexModel)
        expect(f.remote.session(other).configOptions[0]?.currentValue).toBe(codexModel)
        expect(seen.at(-1)).toEqual([id, model, model === deepseekModel])
      }
      expect(
        f.requests.mock.calls
          .filter(([, method]) => method === "session/set_config_option")
          .map(([, , params]) => params)
      ).toEqual([
        { sessionId: id, configId: "model", type: "id", value: deepseekModel },
        { sessionId: id, configId: "model", type: "id", value: codexModel }
      ])
      expect(f.port.started).toEqual(["codex"])
    } finally {
      f.dispose()
    }
  })

  test(`${surface} waits for provider selection before sending and synchronizes the pending state`, async () => {
    const f = await providerWindows()
    const gate = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    try {
      const window = surface === "main" ? f.owner : f.remote
      const id = await window.newSession("/tmp/provider-pending")
      f.fake.configDelay.current = async () => {
        entered.resolve()
        await gate.promise
      }
      const selecting = window.setConfig(id, "model", deepseekModel)
      await entered.promise
      await vi.waitFor(() => expect(f.remote.state.configPending[id]).toBe(true))
      expect(f.owner.state.configPending[id]).toBe(true)
      expect(f.remote.session(id).configOptions[0]?.currentValue).toBe(codexModel)
      const sending = window.prompt(id, [{ type: "text", text: "Provider selection test" }])
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      expect(f.requests.mock.calls.some(([, method]) => method === "session/prompt")).toBe(false)
      gate.resolve()
      await Promise.all([selecting, sending])
      expect(f.remote.session(id).configOptions[0]?.currentValue).toBe(deepseekModel)
      await vi.waitFor(() => expect(Boolean(f.remote.state.configPending[id])).toBe(false))
      expect(
        f.requests.mock.calls
          .filter(([, method]) => ["session/set_config_option", "session/prompt"].includes(method))
          .map(([, method, params]) => [method, params])
      ).toEqual([
        ["session/set_config_option", { sessionId: id, configId: "model", type: "id", value: deepseekModel }],
        [
          "session/prompt",
          {
            sessionId: id,
            prompt: [{ type: "text", text: "Provider selection test" }],
            _meta: { codex: { messageSentAt: expect.any(Number) as number } }
          }
        ]
      ])
      await vi.waitFor(() => expect(f.owner.session(id).state).toBe("idle"))
    } finally {
      gate.resolve()
      f.dispose()
    }
  })

  test(`${surface} preserves Codex and rejects a queued send when switching to DeepSeek fails`, async () => {
    const f = await providerWindows()
    const gate = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    try {
      const window = surface === "main" ? f.owner : f.remote
      const id = await window.newSession("/tmp/provider-failure")
      f.fake.configDelay.current = async () => {
        entered.resolve()
        await gate.promise
        throw new Error("DeepSeek unavailable")
      }
      const selecting = window.setConfig(id, "model", deepseekModel)
      await entered.promise
      const sending = window.prompt(id, [{ type: "text", text: "Do not send on Codex" }])
      const results = Promise.allSettled([selecting, sending])
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      gate.resolve()
      expect((await results).map((result) => result.status)).toEqual(["rejected", "rejected"])
      expect(f.requests.mock.calls.some(([, method]) => method === "session/prompt")).toBe(false)
      expect(f.owner.session(id).configOptions[0]?.currentValue).toBe(codexModel)
      expect(f.remote.session(id).configOptions[0]?.currentValue).toBe(codexModel)
      await vi.waitFor(() => expect(Boolean(f.remote.state.configPending[id])).toBe(false))
      f.fake.configDelay.current = null
      await window.setConfig(id, "model", deepseekModel)
      expect(f.remote.session(id).configOptions[0]?.currentValue).toBe(deepseekModel)
    } finally {
      gate.resolve()
      f.dispose()
    }
  })

  test(`${surface} hands off a DeepSeek draft and can switch it back to Codex before sending`, async () => {
    const f = await providerWindows()
    try {
      const window = surface === "main" ? f.owner : f.remote
      const target = surface === "main" ? "chat" : "main"
      const otherWindow = target === "main" ? f.owner : f.remote
      const native = await window.prepareDraft(surface, "/tmp/provider-draft", codexModel)
      const deepseek = await window.prepareDraft(surface, "/tmp/provider-draft", deepseekModel)
      expect(f.fake.deleted.has(native)).toBe(true)
      expect(f.fake.modelHints.get(deepseek)).toBe(deepseekModel)
      await window.transferDraft(deepseek, target)
      expect(await otherWindow.prepareDraft(target, "/tmp/provider-draft")).toBe(deepseek)
      expect(otherWindow.session(deepseek).configOptions[0]?.currentValue).toBe(deepseekModel)
      const restored = await otherWindow.prepareDraft(target, "/tmp/provider-draft", codexModel)
      expect(f.fake.modelHints.get(restored)).toBe(codexModel)
      expect(f.fake.deleted.has(deepseek)).toBe(true)
      expect(f.owner.state.draftSessions[restored]).toBe(target)
      expect(f.remote.session(restored).configOptions[0]?.currentValue).toBe(codexModel)
      expect(f.fake.configChanges).toEqual([])
    } finally {
      f.dispose()
    }
  })
}

test("floating project views use the owner's full session list and receive mutations", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    expect((await remote.listProjectSessions("/tmp/one")).map((sessionRow) => sessionRow.sessionId)).toEqual(["h1"])
    expect(fake.listRequests).toEqual([{}])
    await owner.renameSession("h1", "Renamed")
    expect((await remote.listProjectSessions("/tmp/one"))[0]?.title).toBe("Renamed")
    expect(fake.listRequests).toHaveLength(1)
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating realtime forwards SDP before start acknowledgement and releases its subscription", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  let receive: Parameters<CodexClient["onRealtime"]>[1] | undefined
  const unsubscribe = vi.fn()
  vi.spyOn(owner, "onRealtime").mockImplementation((_id, fn) => {
    receive = fn
    return unsubscribe
  })
  const start = vi.spyOn(owner, "startRealtime").mockImplementation((sessionId) => {
    receive?.({ sessionId, event: "sdp", data: { sdp: "answer" } })
    return Promise.resolve({})
  })
  const end = vi.spyOn(owner, "stopRealtime").mockImplementation((sessionId) => {
    receive?.({ sessionId, event: "closed", data: { reason: null } })
    return Promise.resolve({})
  })
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    const events: string[] = []
    const unlisten = remote.onRealtime("existing", (event) => events.push(event.event))
    await remote.startRealtime("existing", { outputModality: "audio", transport: { type: "webrtc", sdp: "offer" } })
    expect(events).toEqual(["sdp"])
    expect(start).toHaveBeenCalledWith("existing", {
      outputModality: "audio",
      transport: { type: "webrtc", sdp: "offer" }
    })
    await expect(
      remote.startRealtime("existing", { outputModality: "audio", transport: { type: "webrtc", sdp: "duplicate" } })
    ).rejects.toThrow("A voice call already owns this session")
    expect(unsubscribe).not.toHaveBeenCalled()
    await remote.stopRealtime("existing")
    expect(events).toEqual(["sdp", "closed"])
    expect(end).toHaveBeenCalledTimes(1)
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    unlisten()
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})

test("floating shell commands execute on the main owner with an explicit session id", async () => {
  const fake = createFakeAgent()
  const port = new FakeHubPort(() => fake.app)
  const owner = new CodexClient(() => Promise.resolve(port), { agentId: "codex", launch: { engine: "codex" } })
  const execute = vi.spyOn(owner, "executeShell").mockResolvedValue(undefined)
  const transport = eventBus()
  const stop = await serveChatClient(owner, transport)
  const remote = new RemoteChatClient(transport)
  try {
    await remote.connect()
    await remote.executeShell("target-session", "printf shell-result")
    expect(execute).toHaveBeenCalledExactlyOnceWith("target-session", "printf shell-result")
  } finally {
    remote.disconnect()
    stop()
    owner.disconnect()
  }
})
