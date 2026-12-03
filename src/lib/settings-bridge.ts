// What the settings window needs from the main window's agent connection: the engine
// identity for About and the sign-out action. The settings window has no ACP client of
// its own (a second client would attach the sessions away from the main window), so the
// two windows talk over events, as ALwith Desktop's windows do.

import type * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable"
import type { AccountReadResponse, PendingAction, RateLimitSnapshot } from "@alwith/module-chat/client"
import { emitTo, listen } from "@tauri-apps/api/event"
import * as React from "react"
import { toast } from "sonner"

import type { ResetCreditAttempt, ResetCreditOutcome, ResetCredits } from "./codex-rate-limit-reset"

export type SettingsEvents = { listen: typeof listen; emitTo: typeof emitTo }
const nativeEvents: SettingsEvents = { listen, emitTo }

export type SettingsAgent = {
  name: string
  version: string
  authMethods: acp.AuthMethod[]
  actions: PendingAction[]
} | null
/** `null` while the agent is not connected or does not expose the account methods. */
export type SettingsAccount = {
  account: AccountReadResponse
  rateLimits: RateLimitSnapshot | null
  resetCredits?: ResetCredits | null
} | null

const REQUEST_AGENT = "settings:request-agent"
const AGENT = "settings:agent"
const AUTH_REQUEST = "settings:auth-request"
const AUTH_RESULT = "settings:auth-result"
const REQUEST_ACCOUNT = "settings:request-account"
const ACCOUNT = "settings:account"
export const ACCOUNT_CHANGED = "settings:account-changed"

type AuthRequest = { id: string } & (
  | { action: "login"; methodId: string; extra: Record<string, unknown> }
  | { action: "logout" }
  | { action: "respond"; actionId: string; answer: acp.RequestPermissionResponse | acp.CreateElicitationResponse }
  | { action: "reset-rate-limits"; attempt: ResetCreditAttempt }
)
type AuthResult = { id: string; error: string | null; resetOutcome?: ResetCreditOutcome }
const ACCOUNT_ERROR = "settings:account-error"

/** Main window: answers the settings window's requests. */
export function serveSettingsBridge(
  options: {
    agent: () => SettingsAgent
    subscribe: (listener: () => void) => () => void
    logout: () => Promise<void>
    login: (methodId: string, extra: Record<string, unknown>) => Promise<void>
    respond: (actionId: string, answer: acp.RequestPermissionResponse | acp.CreateElicitationResponse) => void
    resetRateLimits: (attempt: ResetCreditAttempt) => Promise<ResetCreditOutcome>
    /** Account + rate limits from the agent; `null` when unavailable. */
    account: () => Promise<SettingsAccount>
    /** Rolling rate-limit updates; the callback receives each snapshot. */
    onRateLimits: (listener: (limits: RateLimitSnapshot) => void) => () => void
  },
  events: SettingsEvents = nativeEvents
): () => void {
  const { listen, emitTo } = events
  let lastAgent = options.agent()
  const publish = () => {
    const agent = options.agent()
    void emitTo("settings", AGENT, agent)
    if ((lastAgent === null) !== (agent === null)) void publishAccount()
    lastAgent = agent
  }
  let lastAccount: SettingsAccount = null
  let revision = 0
  let disposed = false
  let changingAccount = 0
  let resetting = false
  const publishAccount = async (invalidateResetCredits = false) => {
    const current = ++revision
    try {
      const account = await options.account()
      if (disposed || current !== revision) return
      lastAccount = account
      await emitTo("settings", ACCOUNT, lastAccount)
    } catch (error) {
      if (disposed || current !== revision) return
      if (invalidateResetCredits && lastAccount?.resetCredits) {
        lastAccount = { ...lastAccount, resetCredits: null }
        await emitTo("settings", ACCOUNT, lastAccount)
      }
      await emitTo("settings", ACCOUNT_ERROR, error instanceof Error ? error.message : String(error))
    }
  }
  const unsubscribe = options.subscribe(publish)
  const stopLimits = options.onRateLimits((limits) => {
    if (lastAccount === null) return
    lastAccount = { ...lastAccount, rateLimits: limits }
    void emitTo("settings", ACCOUNT, lastAccount)
  })
  const stops = Promise.all([
    listen(REQUEST_AGENT, publish),
    listen(REQUEST_ACCOUNT, () => void publishAccount()),
    listen<AuthRequest>(
      AUTH_REQUEST,
      ({ payload: request }) =>
        void (async () => {
          const changesAccount = request.action === "login" || request.action === "logout"
          const resetsLimits = request.action === "reset-rate-limits"
          let admitted = false
          try {
            if ((resetting && (resetsLimits || changesAccount)) || (resetsLimits && changingAccount > 0)) {
              throw new Error("A Codex account operation is in progress")
            }
            if (changesAccount) changingAccount++
            if (resetsLimits) resetting = true
            admitted = true
            let resetOutcome: ResetCreditOutcome | undefined
            switch (request.action) {
              case "login":
                await options.login(request.methodId, request.extra)
                await publishAccount()
                break
              case "logout":
                await options.logout()
                await publishAccount()
                break
              case "respond":
                options.respond(request.actionId, request.answer)
                break
              case "reset-rate-limits":
                try {
                  resetOutcome = await options.resetRateLimits(request.attempt)
                } finally {
                  await publishAccount(true)
                }
                break
            }
            if (changesAccount) {
              void Promise.all([emitTo("main", ACCOUNT_CHANGED, null), emitTo("chat", ACCOUNT_CHANGED, null)]).catch(
                (error: unknown) => console.error("Account change notification failed", error)
              )
            }
            await emitTo("settings", AUTH_RESULT, { id: request.id, error: null, resetOutcome } satisfies AuthResult)
          } catch (error) {
            await emitTo("settings", AUTH_RESULT, {
              id: request.id,
              error: error instanceof Error ? error.message : String(error)
            } satisfies AuthResult)
          } finally {
            if (admitted && changesAccount) changingAccount--
            if (admitted && resetsLimits) resetting = false
          }
        })()
    )
  ])
  return () => {
    disposed = true
    revision++
    unsubscribe()
    stopLimits()
    void stops.then((fns) => {
      for (const stop of fns) stop()
    })
  }
}

/** Settings window: the main window's account + rate limits, `undefined` until the first answer. */
let cachedAccount: SettingsAccount | undefined

export function useSettingsAccount(): SettingsAccount | undefined {
  const [account, setAccount] = React.useState<SettingsAccount | undefined>(() => cachedAccount)
  React.useEffect(() => {
    let disposed = false
    const stops = Promise.all([
      listen<SettingsAccount>(ACCOUNT, (event) => {
        if (!disposed) {
          cachedAccount = event.payload
          setAccount(event.payload)
        }
      }),
      listen<string>(ACCOUNT_ERROR, (event) => {
        if (disposed) return
        // A failed refresh must not discard an identity and limits already read successfully.
        if (cachedAccount === undefined) setAccount(null)
        else console.error("Account refresh failed", event.payload)
        if (cachedAccount === undefined) toast.error(event.payload)
      })
    ])
    void stops.then(() => {
      if (!disposed) return emitTo("main", REQUEST_ACCOUNT)
    })
    return () => {
      disposed = true
      void stops.then((fns) => {
        for (const stop of fns) stop()
      })
    }
  }, [])
  return account
}

/** Settings window: the main window's agent, `undefined` until the first answer arrives. */
export function useSettingsAgent(): SettingsAgent | undefined {
  const [agent, setAgent] = React.useState<SettingsAgent | undefined>(undefined)
  React.useEffect(() => {
    let disposed = false
    const stop = listen<SettingsAgent>(AGENT, (event) => {
      if (!disposed) setAgent(event.payload)
    })
    void stop.then(() => {
      if (!disposed) return emitTo("main", REQUEST_AGENT)
    })
    return () => {
      disposed = true
      void stop.then((fn) => fn())
    }
  }, [])
  return agent
}

/** Settings window: asks the main window to sign out of Codex. */
async function requestAuth(request: AuthRequest, { listen, emitTo }: SettingsEvents): Promise<AuthResult> {
  let resolve!: (result: AuthResult) => void
  const promise = new Promise<AuthResult>((done) => {
    resolve = done
  })
  const stop = await listen<AuthResult>(AUTH_RESULT, (event) => {
    if (event.payload.id === request.id) resolve(event.payload)
  })
  try {
    await emitTo("main", AUTH_REQUEST, request)
    const result = await promise
    if (result.error !== null) throw new Error(result.error)
    return result
  } finally {
    stop()
  }
}

export function createSettingsAuthClient(events: SettingsEvents) {
  const auth = async (request: AuthRequest): Promise<void> => {
    await requestAuth(request, events)
  }
  return {
    requestSignOut: () => auth({ id: crypto.randomUUID(), action: "logout" }),
    requestSignIn: (methodId: string, extra: Record<string, unknown>) =>
      auth({ id: crypto.randomUUID(), action: "login", methodId, extra }),
    requestActionResponse: (actionId: string, answer: acp.RequestPermissionResponse | acp.CreateElicitationResponse) =>
      auth({ id: crypto.randomUUID(), action: "respond", actionId, answer }),
    requestResetRateLimits: async (attempt: ResetCreditAttempt): Promise<ResetCreditOutcome> => {
      const { resetOutcome } = await requestAuth(
        { id: crypto.randomUUID(), action: "reset-rate-limits", attempt },
        events
      )
      if (resetOutcome === undefined) throw new Error("Codex usage reset returned no outcome")
      return resetOutcome
    }
  }
}

export const { requestSignOut, requestSignIn, requestActionResponse, requestResetRateLimits } =
  createSettingsAuthClient(nativeEvents)
