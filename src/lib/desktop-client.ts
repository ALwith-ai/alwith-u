import type { ResumeSessionResponse, SessionUpdate } from "@agentclientprotocol/sdk/experimental/v2/unstable"
import type {
  AppsInstalledParams,
  FuzzyFileSearchParams,
  FuzzyFileSearchResponse,
  PromptOptions,
  SessionRequestOptions
} from "@alwith/module-chat/client"
import { CodexClient } from "@alwith/module-chat/client"
import type { TerminalClient } from "@alwith/module-terminal"

import { useBrowserQuickChat } from "@/features/browser/quick-chat-state"
import { deleteSessionInputMode } from "@/features/chat/composer/input-mode-config"
import { deleteChatFolder } from "@/features/chat/folder-chat"
import { handoffDraftDeviceAttachments } from "@/features/device/draft-attachment"
import { pluginCreatorPrompt } from "@/features/plugins/plugin-creator"

import { logBackgroundError } from "./background-errors"
import { hasForkTurn } from "./fork-turn"
import { initialFileResults } from "./initial-file-results"
import { codexWorkingDirectory } from "./path"
import { type SessionActionOrigin, traceSessionAction } from "./session-action-trace"
import { projectTurnRetry } from "./turn-retry"

type EnterpriseRevocation = { sessionId: string; model: string; revision: string }

type EnterpriseReplay = {
  notification?: EnterpriseRevocation
  pending: number
}

/** Main owns native filesystem access; floating clients forward this method to it. */
export class DesktopCodexClient extends CodexClient {
  override cancel(id: string, origin: SessionActionOrigin = "chat-client"): Promise<void> {
    return traceSessionAction(id, "session/cancel", origin, () => super.cancel(id))
  }

  override stopSession(id: string, origin: SessionActionOrigin = "chat-client"): Promise<void> {
    return traceSessionAction(id, "session/close", origin, () => super.stopSession(id))
  }

  override close(id: string, origin: SessionActionOrigin = "chat-client"): Promise<void> {
    return traceSessionAction(id, "session/close", origin, () => super.close(id))
  }
  private readonly terminals: Pick<TerminalClient, "closeSession" | "adoptSession"> | undefined
  private readonly deleting = new Map<string, Promise<void>>()
  private readonly enterpriseReplays = new Map<string, EnterpriseReplay>()
  private readonly enterpriseRevisions = new Map<string, bigint>()
  private readonly enterpriseModels = new Map<string, string>()
  private readonly resolveConfiguredModel: ConstructorParameters<typeof CodexClient>[1]["resolveModel"]
  constructor(
    openPort: ConstructorParameters<typeof CodexClient>[0],
    options: ConstructorParameters<typeof CodexClient>[1],
    terminals?: Pick<TerminalClient, "closeSession" | "adoptSession">
  ) {
    super(openPort, options)
    this.terminals = terminals
    this.resolveConfiguredModel = options.resolveModel
  }

  override newSession(...[cwd, model, owner]: Parameters<CodexClient["newSession"]>): Promise<string> {
    return super.newSession(cwd === undefined ? undefined : codexWorkingDirectory(cwd), model, owner)
  }

  override createProjectChat(
    ...[projectId, cwd, options]: Parameters<CodexClient["createProjectChat"]>
  ): Promise<string> {
    return super.createProjectChat(projectId, codexWorkingDirectory(cwd), options)
  }

  override prepareDraft(
    ...[owner, cwd, model, nativeDefault, inputMode, projectId]: Parameters<CodexClient["prepareDraft"]>
  ): Promise<string> {
    return super.prepareDraft(
      owner,
      cwd === undefined ? undefined : codexWorkingDirectory(cwd),
      model,
      nativeDefault,
      inputMode,
      projectId
    )
  }

  override prompt(...[id, prompt, options]: Parameters<CodexClient["prompt"]>): Promise<string> {
    return super.prompt(id, pluginCreatorPrompt(prompt), options)
  }

  override canForkAfterTurn(id: string, turnId: string): boolean {
    return (
      this.holds(id) &&
      hasForkTurn(this.session(id), this.state.historyNavigation[id], turnId) &&
      super.canForkAfterTurn(id, turnId)
    )
  }

  observeEnterpriseRevocations(revocations: readonly EnterpriseRevocation[]): void {
    for (const revocation of revocations) {
      const { sessionId, revision } = revocation
      const replay = this.enterpriseReplays.get(sessionId)
      if (replay && !this.state.sessions[sessionId]?.attached) {
        if (!replay.notification || BigInt(revision) > BigInt(replay.notification.revision))
          replay.notification = revocation
      } else this.applyEnterpriseRevocation(revocation)
    }
  }

  private applyEnterpriseRevocation({ sessionId, model, revision }: EnterpriseRevocation): void {
    const value = BigInt(revision)
    const current = this.enterpriseRevisions.get(sessionId)
    if (current !== undefined && value <= current) return
    this.enterpriseRevisions.set(sessionId, value)
    this.enterpriseModels.set(sessionId, model)
    this.markAccountModelsUnavailable([sessionId])
  }

  override async open(...[id, cwd, owner]: Parameters<CodexClient["open"]>): Promise<void> {
    const model = this.enterpriseModels.get(id)
    if (typeof owner !== "object" && model && this.state.modelRecovery[id] && this.state.sessions[id]) {
      const available = this.resolveConfiguredModel
        ? await this.resolveConfiguredModel(model, "session").catch((reason: unknown) => {
            if (reason instanceof Error && reason.message.includes("model is unavailable")) return null
            throw reason
          })
        : model
      if (available && this.state.modelRecovery[id]) await this.resumeModel(id, available)
    }
    await super.open(id, cwd, owner)
  }

  protected override replay(id: string, cwd: string, options?: SessionRequestOptions): Promise<void> {
    const directory = codexWorkingDirectory(cwd)
    const replay = this.enterpriseReplays.get(id) ?? { pending: 0 }
    replay.pending++
    this.enterpriseReplays.set(id, replay)
    return super.replay(id, directory, options).finally(() => {
      if (--replay.pending !== 0) return
      this.enterpriseReplays.delete(id)
      if (replay.notification) this.applyEnterpriseRevocation(replay.notification)
    })
  }

  protected override onReplayed(id: string, response: ResumeSessionResponse): void {
    const metadata = response._meta?.alwith as { enterpriseAuthorizationRevision?: string } | undefined
    const revision = metadata?.enterpriseAuthorizationRevision
    if (typeof revision === "string") {
      const confirmed = BigInt(revision)
      const current = this.enterpriseRevisions.get(id)
      if (current === undefined || confirmed >= current) {
        this.enterpriseRevisions.set(id, confirmed)
        this.enterpriseModels.delete(id)
      }
    }
    const replay = this.enterpriseReplays.get(id)
    if (replay?.notification) {
      this.applyEnterpriseRevocation(replay.notification)
      delete replay.notification
    }
    super.onReplayed(id, response)
  }

  protected override onUpdate(sessionId: string, update: SessionUpdate): void {
    const previous = this.sessions.sessions.get(sessionId)
    super.onUpdate(sessionId, update)
    const session = this.sessions.sessions.get(sessionId)
    if (!previous || !session || session === previous) return
    const projected = projectTurnRetry(previous, session, update)
    if (projected !== session) this.publishSession(projected)
  }

  override async installedApps(params?: AppsInstalledParams): ReturnType<CodexClient["installedApps"]> {
    const response = await super.installedApps(params)
    return {
      ...response,
      apps: response.apps.filter((app) => {
        // These account applications have no corresponding U experience.
        const name = (app.runtimeName ?? app.id).toLowerCase().replaceAll(/[\s/_-]+/g, "")
        return !["pets", "pages", "space", "chatgptspace", "pagesspace"].includes(name)
      })
    }
  }

  protected override promptMeta(id: string, options: PromptOptions): Record<string, unknown> | undefined {
    const { workspaceFolder, ...meta } = options.meta ?? {}
    if (typeof workspaceFolder !== "string") return super.promptMeta(id, options)
    const resolved = super.promptMeta(id, { ...options, meta })
    const alwith = resolved?.alwith as { applicationContext?: Record<string, string | null> } | undefined
    return {
      ...resolved,
      alwith: {
        ...alwith,
        applicationContext: {
          ...alwith?.applicationContext,
          workspaceFolder: `The user started this conversation in ${JSON.stringify(workspaceFolder)}.`
        }
      }
    }
  }

  override async archive(sessionId: string): Promise<void> {
    await this.terminals?.closeSession(sessionId)
    await super.archive(sessionId)
    if (useBrowserQuickChat.getState().sessionId === sessionId)
      useBrowserQuickChat.setState({ sessionId: null, cwd: null })
  }

  override delete(sessionId: string): Promise<void> {
    const pending = this.deleting.get(sessionId)
    if (pending) return pending
    const draft = Boolean(this.state.drafts[sessionId])
    const operation = Promise.resolve()
      .then(async () => {
        // A draft that is being replaced, as when its model changes, already has its successor in the same
        // slot: its terminals move there. Any other deleted conversation closes its own.
        const owner = this.state.draftSessions[sessionId]
        const successor =
          owner === undefined
            ? undefined
            : Object.keys(this.state.draftSessions).find(
                (id) => id !== sessionId && this.state.draftSessions[id] === owner
              )
        if (successor === undefined) await this.terminals?.closeSession(sessionId)
        else await this.terminals?.adoptSession(sessionId, successor)
        if (successor === undefined) await super.delete(sessionId)
        else await handoffDraftDeviceAttachments(sessionId, successor, () => super.delete(sessionId))
        if (useBrowserQuickChat.getState().sessionId === sessionId)
          useBrowserQuickChat.setState({ sessionId: null, cwd: null })
        if (!draft)
          void deleteChatFolder(sessionId).catch((error) => logBackgroundError("chat-folder-preferences", error))
        await deleteSessionInputMode(sessionId)
      })
      .finally(() => this.deleting.delete(sessionId))
    this.deleting.set(sessionId, operation)
    return operation
  }

  override async fuzzyFileSearch(params: FuzzyFileSearchParams): Promise<FuzzyFileSearchResponse> {
    return {
      files: (await Promise.all(params.roots.map((root) => initialFileResults(root, params.query)))).flat().slice(0, 50)
    }
  }
}
