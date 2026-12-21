import type {
  ResetCreditAttempt,
  ResetCreditOutcome,
  SettingsAccount,
  SettingsAgent,
  SettingsBridgeClient,
  SettingsEvents
} from "@alwith/module-chat/settings"
import { useStore } from "zustand"
import { createStore } from "zustand/vanilla"

import { client } from "./client"

export type { SettingsAccount, SettingsAgent } from "@alwith/module-chat/settings"
export const accountPreview = createStore<{ account: SettingsAccount | undefined }>(() => ({ account: undefined }))
export type AccountCase =
  | "ready"
  | "loading"
  | "unavailable"
  | "apiKey"
  | "bedrock"
  | "noLimits"
  | "emptyLimits"
  | "exhausted"
  | "resetAvailable"
  | "signingIn"
  | "signingOut"
  | "error"
let mode: AccountCase = "ready"
export async function resetAccount(signedIn = true, kind: AccountCase = "ready"): Promise<void> {
  mode = kind
  if (kind === "loading" || kind === "unavailable") {
    accountPreview.setState({ account: kind === "loading" ? undefined : null })
    return
  }
  const limits = await client.readRateLimits()
  const identity = await client.readAccount()
  accountPreview.setState({
    account: {
      account: signedIn
        ? {
            ...identity,
            account:
              kind === "apiKey"
                ? { type: "apiKey" }
                : kind === "bedrock"
                  ? { type: "amazonBedrock", usesCodexManagedCredentials: true }
                  : identity.account
          }
        : { account: null, userId: null, requiresOpenaiAuth: true, workspaceRouting: null },
      ...(signedIn && kind === "resetAvailable"
        ? { resetCredits: { accountKey: "preview", availableCount: 1, credits: null } }
        : {}),
      rateLimits:
        kind === "noLimits"
          ? null
          : kind === "emptyLimits"
            ? { ...limits, primary: null, secondary: null }
            : kind === "exhausted" || kind === "resetAvailable"
              ? {
                  ...limits,
                  primary: limits.primary && { ...limits.primary, usedPercent: 100 },
                  secondary: limits.secondary && { ...limits.secondary, usedPercent: 100 },
                  spendControlReached: true
                }
              : limits
    }
  })
}
function useSettingsAccount() {
  return useStore(accountPreview, (state) => state.account)
}
function useSettingsAgent(): SettingsAgent {
  return { name: "Codex", version: "0.174.0", authMethods: client.state.agent?.authMethods ?? [], actions: [] }
}
async function requestSignIn(): Promise<void> {
  if (mode === "signingIn") return new Promise(() => {})
  if (mode === "error") throw new Error("模拟身份验证失败，请重试。")
  await resetAccount(true)
}
async function requestSignOut(): Promise<void> {
  if (mode === "signingOut") return new Promise(() => {})
  if (mode === "error") throw new Error("模拟退出失败，请重试。")
  await resetAccount(false)
}
async function requestActionResponse(): Promise<void> {}
function requestResetRateLimits(attempt: ResetCreditAttempt): Promise<ResetCreditOutcome> {
  if (mode === "resetAvailable" && attempt.accountKey === accountPreview.getState().account?.resetCredits?.accountKey) {
    const current = accountPreview.getState().account
    const limits = current?.rateLimits
    if (!current || !limits) return Promise.resolve("nothingToReset")
    mode = "ready"
    accountPreview.setState({
      account: {
        ...current,
        resetCredits: { accountKey: attempt.accountKey, availableCount: 0, credits: null },
        rateLimits: {
          ...limits,
          primary: limits.primary && { ...limits.primary, usedPercent: 0 },
          secondary: limits.secondary && { ...limits.secondary, usedPercent: 0 },
          spendControlReached: false
        }
      }
    })
    return Promise.resolve("reset")
  }
  return Promise.resolve("noCredit")
}
export const settingsBridge: SettingsBridgeClient = {
  useSettingsAccount,
  useSettingsAgent,
  requestSignIn,
  requestSignOut,
  requestActionResponse,
  requestResetRateLimits
}
/** Stories have no second window: nothing is sent and nothing arrives. */
export const settingsEvents: SettingsEvents = {
  listen: () => Promise.resolve(() => {}),
  emitTo: () => Promise.resolve()
}
