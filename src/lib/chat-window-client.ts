// Only main owns the ACP connection. The chat window receives projections and forwards
// a fixed set of actions; it never attaches an agent or persists another conversation.

import type { RateLimitSnapshot, RealtimeEvent, Session } from "@alwith/module-chat/client"
import { type AppState, CodexClient, macProjectPaths } from "@alwith/module-chat/client"
import { emitTo, listen } from "@tauri-apps/api/event"

import {
  computerPreviewSessions,
  floatingComputerPreviewSessions,
  floatingPendingComputerCalls,
  pendingComputerCalls,
  stopComputerPreview
} from "@/features/computer/pending-calls"
import { errorMessage, logBackgroundError } from "@/lib/background-errors"
import { isMac } from "@/lib/platform"
import { asError } from "@/lib/text"

import { hasForkTurn } from "./fork-turn"
import type { SessionActionOrigin } from "./session-action-trace"

export type ChatEvents = { listen: typeof listen; emitTo: typeof emitTo }
const events: ChatEvents = { listen, emitTo }
const REQUEST = "chat:client-request"
const RECEIVED = "chat:client-received"
const RESPONSE = "chat:client-response"
const STATE = "chat:client-state"
const LIMITS = "chat:client-limits"
const CLOSED = "chat:client-closed"
const REALTIME = "chat:client-realtime"
const METHODS = [
  "connect",
  "login",
  "refreshProjectContext",
  "startRealtime",
  "stopRealtime",
  "newSession",
  "createQuickChat",
  "createProjectChat",
  "prepareDraft",
  "discardDraft",
  "transferDraft",
  "fork",
  "readSessionSummary",
  "readInputConfig",
  "writeInputConfig",
  "listSessions",
  "listArchived",
  "open",
  "loadOlderHistory",
  "activityReply",
  "loadHistoryNavigation",
  "previewHistoryTurn",
  "loadHistoryTurn",
  "prompt",
  "rewind",
  "executeShell",
  "retrySession",
  "cancel",
  "close",
  "stopSession",
  "stopComputerPreview",
  "setConfig",
  "resumeModel",
  "respond",
  "readRateLimits",
  "installedApps",
  "fuzzyFileSearch",
  "renameSession",
  "delete"
] as const
type Method = (typeof METHODS)[number]
type ChatActions = CodexClient & { stopComputerPreview: typeof stopComputerPreview }
// Object properties preserve omitted arguments across JSON without conflating them with null.
type Request = { connectionId: string; id: string; method: Method; args: { value?: unknown }[] }
type Received = Pick<Request, "connectionId" | "id">
type Response = { connectionId: string; id: string; result?: unknown; error?: { message: string; code?: number } }
type Projection = {
  connectionId: string
  revision: number
  patch: Partial<AppState>
  reset: boolean
  removedSessions: string[]
  pendingComputerCalls: readonly string[]
  computerPreviewSessions: readonly string[]
}

/** Installed once by the authenticated main App. Listener readiness precedes opening a window. */
export async function serveChatClient(
  owner: CodexClient,
  transport: ChatEvents = events,
  onError: (error: unknown) => void = console.error
): Promise<() => void> {
  const realtime = new Map<string, () => void>()
  let connectionId: string | null = null
  let disposed = false
  let revision = 0
  let previous: AppState | null = null
  let publishing: Promise<void> | null = null
  let scheduled: Promise<void> | null = null
  const publish = (): Promise<void> => {
    if (disposed || connectionId === null) return Promise.resolve()
    if (scheduled !== null) return scheduled
    // Each caller waits for the snapshot containing its completed action, not for
    // every later update in other conversations to drain from the delivery queue.
    const next = (publishing ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        scheduled = null
        const identity = connectionId
        const state = owner.state
        if (disposed || identity === null) return
        const patch: Partial<AppState> = {}
        for (const key of Object.keys(state) as (keyof AppState)[]) {
          if (key !== "sessions" && (previous === null ? true : state[key] !== previous[key]))
            Object.assign(patch, { [key]: state[key] })
        }
        const sessions = Object.fromEntries(
          Object.entries(state.sessions).filter(([id, session]) =>
            previous === null ? true : previous.sessions[id] !== session
          )
        )
        if (Object.keys(sessions).length > 0) patch.sessions = sessions
        const removedSessions =
          previous === null ? [] : Object.keys(previous.sessions).filter((id) => !(id in state.sessions))
        const payload: Projection = {
          connectionId: identity,
          revision: ++revision,
          patch,
          reset: previous === null,
          removedSessions,
          pendingComputerCalls: pendingComputerCalls.getState(),
          computerPreviewSessions: computerPreviewSessions.getState()
        }
        await transport.emitTo("chat", STATE, payload)
        if (identity === connectionId) previous = state
      })
      .catch((error: unknown) => {
        // A failed delivery must not poison later snapshots.
        previous = null
        throw error
      })
    publishing = scheduled = next
    const settled = () => {
      if (publishing === next) publishing = null
    }
    void next.then(settled, settled)
    return next
  }

  const stop = await transport.listen<Request>(
    REQUEST,
    ({ payload: request }) =>
      void (async () => {
        if (disposed) return
        let startedSession: string | undefined
        try {
          if (!METHODS.includes(request.method) || !Array.isArray(request.args)) throw new Error("Invalid chat action")
          const args = request.args.map((argument) => {
            if (typeof argument !== "object" || argument === null || Array.isArray(argument))
              throw new Error("Invalid chat argument")
            return argument.value
          })
          if (request.method === "connect") {
            if (connectionId !== null && connectionId !== request.connectionId) {
              for (const [sessionId, unsubscribe] of realtime) {
                unsubscribe()
                await owner.stopRealtime(sessionId)
              }
              realtime.clear()
            }
            connectionId = request.connectionId
            previous = null
          } else if (request.connectionId !== connectionId) throw new Error("Chat window connection expired")
          // Transport receipt is separate from the agent's prompt receipt: compaction
          // and other pre-turn work may legitimately delay message insertion.
          await transport.emitTo("chat", RECEIVED, {
            connectionId: request.connectionId,
            id: request.id
          } satisfies Received)
          if (request.method === "startRealtime") {
            const sessionId = args[0]
            if (typeof sessionId !== "string") throw new Error("Invalid voice session")
            if (realtime.has(sessionId)) throw new Error("A voice call already owns this session")
            const identity = connectionId
            startedSession = sessionId
            realtime.set(
              sessionId,
              owner.onRealtime(sessionId, (event) => {
                if (disposed || identity !== connectionId) return
                void transport.emitTo("chat", REALTIME, { connectionId: identity, event }).catch(onError)
                if (event.event === "closed" || event.event === "disconnected") {
                  realtime.get(sessionId)?.()
                  realtime.delete(sessionId)
                }
              })
            )
          }
          // The receiving surface, not a remote payload, determines cancellation provenance.
          if (["cancel", "close", "stopSession"].includes(request.method)) args[1] = "floating-chat"
          let result: unknown
          if (request.method === "stopComputerPreview") {
            const sessionId = args[0]
            if (typeof sessionId !== "string") throw new Error("Invalid computer session")
            await stopComputerPreview(sessionId)
          } else {
            const action = Reflect.get(owner, request.method) as (...args: unknown[]) => unknown
            result = await action.apply(owner, args)
          }
          if (disposed || connectionId !== request.connectionId) return
          await publish()
          await transport.emitTo("chat", RESPONSE, { connectionId, id: request.id, result } satisfies Response)
        } catch (error) {
          if (disposed) return
          if (startedSession !== undefined) {
            realtime.get(startedSession)?.()
            realtime.delete(startedSession)
          }
          const code =
            typeof error === "object" && error !== null && "code" in error && typeof error.code === "number"
              ? error.code
              : undefined
          await transport.emitTo("chat", RESPONSE, {
            connectionId: request.connectionId,
            id: request.id,
            error: {
              message: errorMessage(error),
              ...(code === undefined ? {} : { code })
            }
          } satisfies Response)
        }
      })()
  )
  const onStateChange = () => {
    void publish().catch(onError)
  }
  const stopState = owner.store.subscribe(onStateChange)
  const stopComputerPreviews = computerPreviewSessions.subscribe(onStateChange)
  const stopComputerCalls = pendingComputerCalls.subscribe(onStateChange)
  const stopLimits = owner.onRateLimits((limits) => {
    if (connectionId !== null) void transport.emitTo("chat", LIMITS, { connectionId, limits })
  })
  return () => {
    disposed = true
    stop()
    stopState()
    stopComputerCalls()
    stopComputerPreviews()
    stopLimits()
    for (const [id, unsubscribe] of realtime) {
      unsubscribe()
      void owner.stopRealtime(id).catch(onError)
    }
    realtime.clear()
    void transport.emitTo("chat", CLOSED, { connectionId })
  }
}

export class RemoteChatClient extends CodexClient {
  private readonly transport: ChatEvents
  private connectionId = crypto.randomUUID()
  private ready: Promise<void> | null = null
  private stopListeners: (() => void)[] = []
  private revision = 0
  private readonly realtimeListeners = new Map<string, Set<(event: RealtimeEvent) => void>>()
  private readonly limitsListeners = new Set<(limits: RateLimitSnapshot) => void>()
  private readonly pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> | null }
  >()

  constructor(transport: ChatEvents = events) {
    super(
      () => {
        return Promise.try(() => {
          throw new Error("Chat window cannot own an agent connection")
        })
      },
      { agentId: "codex", launch: { engine: "codex" }, projectPaths: isMac() ? macProjectPaths : undefined }
    )
    this.transport = transport
  }

  override connect(): Promise<void> {
    const identity = this.connectionId
    this.ready ??= this.initialize()
    return this.ready.then(async () => {
      if (identity !== this.connectionId) throw new Error("Chat window disconnected")
      await this.request("connect", [])
    })
  }

  private async initialize(): Promise<void> {
    const identity = this.connectionId
    const stops = await Promise.all([
      this.transport.listen<Received>(RECEIVED, ({ payload }) => {
        if (payload.connectionId !== this.connectionId) return
        const pending = this.pending.get(payload.id)
        if (!pending || pending.timer === null) return
        clearTimeout(pending.timer)
        pending.timer = null
      }),
      this.transport.listen<Response>(RESPONSE, ({ payload }) => {
        if (payload.connectionId !== this.connectionId) return
        const pending = this.pending.get(payload.id)
        if (!pending) return
        this.pending.delete(payload.id)
        if (pending.timer !== null) clearTimeout(pending.timer)
        if (payload.error) pending.reject(Object.assign(new Error(payload.error.message), { code: payload.error.code }))
        else pending.resolve(payload.result)
      }),
      this.transport.listen<{ connectionId: string; event: RealtimeEvent }>(REALTIME, ({ payload }) => {
        if (payload.connectionId !== this.connectionId) return
        const listeners = this.realtimeListeners.get(payload.event.sessionId)
        if (listeners !== undefined) for (const receive of listeners) receive(payload.event)
      }),
      this.transport.listen<Projection>(STATE, ({ payload }) => {
        if (payload.connectionId !== this.connectionId || payload.revision <= this.revision) return
        this.revision = payload.revision
        floatingPendingComputerCalls.setState(payload.pendingComputerCalls, true)
        floatingComputerPreviewSessions.setState(payload.computerPreviewSessions, true)
        this.store.setState((state) => {
          const sessions = { ...(payload.reset ? {} : state.sessions), ...payload.patch.sessions }
          for (const id of payload.removedSessions) delete sessions[id]
          return { ...payload.patch, sessions }
        })
      }),
      this.transport.listen<{ connectionId: string; limits: RateLimitSnapshot }>(LIMITS, ({ payload }) => {
        if (payload.connectionId === this.connectionId)
          for (const listener of this.limitsListeners) listener(payload.limits)
      }),
      this.transport.listen<{ connectionId: string }>(CLOSED, ({ payload }) => {
        if (payload.connectionId === this.connectionId) this.disconnect()
      })
    ])
    if (identity !== this.connectionId) {
      for (const stop of stops) stop()
      throw new Error("Chat window disconnected")
    }
    this.stopListeners = stops
  }

  private request<M extends Method>(
    method: M,
    args: M extends "cancel" | "stopSession" ? [id: string, origin?: SessionActionOrigin] : Parameters<ChatActions[M]>
  ): Promise<Awaited<ReturnType<ChatActions[M]>>> {
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      // Bound delivery to main, not execution by the agent. Never retry writes on a lost receipt.
      const timer = setTimeout(() => {
        this.pending.delete(id)
        const error = Object.assign(new Error(`Main window did not answer the chat request (${method})`), {
          method,
          data: { requestId: id, timeoutMs: 120_000 }
        })
        logBackgroundError("chat-window/request-timeout", error)
        reject(error)
      }, 120_000)
      this.pending.set(id, { resolve: (value) => resolve(value as Awaited<ReturnType<ChatActions[M]>>), reject, timer })
      void this.transport
        .emitTo("main", REQUEST, {
          connectionId: this.connectionId,
          id,
          method,
          args: args.map((value) => ({ value }))
        } satisfies Request)
        .catch((error: unknown) => {
          clearTimeout(timer)
          this.pending.delete(id)
          reject(asError(error))
        })
    })
  }

  override disconnect(): void {
    for (const [sessionId, listeners] of this.realtimeListeners) {
      void this.request("stopRealtime", [sessionId]).catch((error) => console.error(error))
      for (const receive of listeners) receive({ sessionId, event: "disconnected", data: {} })
    }
    this.realtimeListeners.clear()
    this.connectionId = crypto.randomUUID()
    for (const stop of this.stopListeners.splice(0)) stop()
    for (const pending of this.pending.values()) {
      if (pending.timer !== null) clearTimeout(pending.timer)
      pending.reject(new Error("Chat window disconnected"))
    }
    this.pending.clear()
    this.ready = null
    this.revision = 0
    floatingPendingComputerCalls.setState([], true)
    floatingComputerPreviewSessions.setState([], true)
    this.store.setState({
      connection: "disconnected",
      agent: null,
      sessions: {},
      historyPages: {},
      historyNavigation: {},
      actions: [],
      runStates: {},
      draftSessions: {},
      draftProjectIds: {},
      sessionWindows: {},
      modelRecovery: {},
      nativeModels: [],
      configPending: {},
      drafts: {},
      sessionList: [],
      sessionListLoaded: false,
      sessionListLoading: false,
      sessionListError: null,
      archivedSessions: [],
      archivedCursor: null,
      archivedLoaded: false,
      forkOrigins: {}
    })
  }

  override session(id: string): Session {
    const session = this.state.sessions[id]
    if (!session) throw new Error(`Unknown session: ${id}`)
    return session
  }

  override canForkAfterTurn(id: string, turnId: string): boolean {
    return (
      hasForkTurn(this.state.sessions[id], this.state.historyNavigation[id], turnId) &&
      super.canForkAfterTurn(id, turnId)
    )
  }
  override startRealtime(...args: Parameters<CodexClient["startRealtime"]>) {
    return this.request("startRealtime", args)
  }
  override stopRealtime(...args: Parameters<CodexClient["stopRealtime"]>) {
    return this.request("stopRealtime", args)
  }
  override onRealtime(sessionId: string, receive: (event: RealtimeEvent) => void): () => void {
    let listeners = this.realtimeListeners.get(sessionId)
    if (listeners === undefined) {
      listeners = new Set()
      this.realtimeListeners.set(sessionId, listeners)
    }
    listeners.add(receive)
    return () => {
      listeners.delete(receive)
      if (listeners.size === 0) this.realtimeListeners.delete(sessionId)
    }
  }
  override refreshProjectContext(
    ...args: Parameters<CodexClient["refreshProjectContext"]>
  ): ReturnType<CodexClient["refreshProjectContext"]> {
    return this.request("refreshProjectContext", args)
  }
  override readInputConfig(...args: Parameters<CodexClient["readInputConfig"]>) {
    return this.request("readInputConfig", args)
  }
  override writeInputConfig(...args: Parameters<CodexClient["writeInputConfig"]>) {
    return this.request("writeInputConfig", args)
  }
  override listSessions(...args: Parameters<CodexClient["listSessions"]>): Promise<void> {
    return this.request("listSessions", args)
  }
  override listArchived(...args: Parameters<CodexClient["listArchived"]>): Promise<void> {
    return this.request("listArchived", args)
  }
  override prepareDraft(...args: Parameters<CodexClient["prepareDraft"]>): Promise<string> {
    return this.request("prepareDraft", args)
  }
  override discardDraft(...args: Parameters<CodexClient["discardDraft"]>): Promise<void> {
    return this.request("discardDraft", args)
  }
  override transferDraft(...args: Parameters<CodexClient["transferDraft"]>): Promise<void> {
    return this.request("transferDraft", args)
  }
  override createQuickChat(...args: Parameters<CodexClient["createQuickChat"]>): Promise<string> {
    return this.request("createQuickChat", args)
  }
  override createProjectChat(...args: Parameters<CodexClient["createProjectChat"]>): Promise<string> {
    return this.request("createProjectChat", args)
  }
  override newSession(...args: Parameters<CodexClient["newSession"]>): Promise<string> {
    return this.request("newSession", [args[0], args[1] ?? null, "chat"])
  }
  override readSessionSummary(
    ...args: Parameters<CodexClient["readSessionSummary"]>
  ): ReturnType<CodexClient["readSessionSummary"]> {
    return this.request("readSessionSummary", args)
  }

  override fork(...args: Parameters<CodexClient["fork"]>): Promise<string> {
    return this.request("fork", args)
  }
  override open(...args: Parameters<CodexClient["open"]>): Promise<void> {
    return this.request("open", [args[0], args[1], typeof args[2] === "object" ? args[2] : "chat"])
  }
  override activityReply(...args: Parameters<CodexClient["activityReply"]>): Promise<string | null> {
    return this.request("activityReply", args)
  }
  override loadOlderHistory(...args: Parameters<CodexClient["loadOlderHistory"]>): Promise<void> {
    return this.request("loadOlderHistory", args)
  }
  override loadHistoryNavigation(...args: Parameters<CodexClient["loadHistoryNavigation"]>): Promise<void> {
    return this.request("loadHistoryNavigation", args)
  }
  override previewHistoryTurn(...args: Parameters<CodexClient["previewHistoryTurn"]>): Promise<void> {
    return this.request("previewHistoryTurn", args)
  }
  override loadHistoryTurn(...args: Parameters<CodexClient["loadHistoryTurn"]>): Promise<void> {
    return this.request("loadHistoryTurn", args)
  }
  override renameSession(...args: Parameters<CodexClient["renameSession"]>): Promise<void> {
    return this.request("renameSession", args)
  }
  override delete(...args: Parameters<CodexClient["delete"]>): Promise<void> {
    return this.request("delete", args)
  }
  override prompt(...args: Parameters<CodexClient["prompt"]>): Promise<string> {
    return this.request("prompt", args)
  }
  override rewind(...args: Parameters<CodexClient["rewind"]>): Promise<void> {
    return this.request("rewind", args)
  }
  override executeShell(...args: Parameters<CodexClient["executeShell"]>): ReturnType<CodexClient["executeShell"]> {
    return this.request("executeShell", args)
  }
  override retrySession(...args: Parameters<CodexClient["retrySession"]>): Promise<void> {
    return this.request("retrySession", args)
  }
  override cancel(id: string, origin: SessionActionOrigin = "floating-chat"): Promise<void> {
    return this.request("cancel", [id, origin])
  }
  override close(...args: Parameters<CodexClient["close"]>): Promise<void> {
    return this.request("close", args)
  }

  override stopSession(id: string, origin: SessionActionOrigin = "floating-chat"): Promise<void> {
    return this.request("stopSession", [id, origin])
  }

  stopComputerPreview(id: string): Promise<void> {
    return this.request("stopComputerPreview", [id])
  }
  override login(...args: Parameters<CodexClient["login"]>): Promise<void> {
    return this.request("login", args)
  }
  override resumeModel(...args: Parameters<CodexClient["resumeModel"]>): Promise<void> {
    return this.request("resumeModel", args)
  }

  override setConfig(...args: Parameters<CodexClient["setConfig"]>): Promise<void> {
    return this.request("setConfig", [args[0], args[1], args[2], "chat"])
  }
  override respond(...args: Parameters<CodexClient["respond"]>): void {
    // Existing approval UI uses synchronous respond; surface asynchronous failures globally.
    void this.request("respond", args)
  }
  override readRateLimits(): Promise<RateLimitSnapshot> {
    return this.request("readRateLimits", [])
  }
  override installedApps(...args: Parameters<CodexClient["installedApps"]>): ReturnType<CodexClient["installedApps"]> {
    return this.request("installedApps", args)
  }
  override fuzzyFileSearch(
    ...args: Parameters<CodexClient["fuzzyFileSearch"]>
  ): ReturnType<CodexClient["fuzzyFileSearch"]> {
    return this.request("fuzzyFileSearch", args)
  }
  override onRateLimits(listener: (limits: RateLimitSnapshot) => void): () => void {
    this.limitsListeners.add(listener)
    return () => {
      this.limitsListeners.delete(listener)
    }
  }
}
