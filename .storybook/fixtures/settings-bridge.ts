import { useStore } from "zustand"
import { createStore } from "zustand/vanilla"

import type { ResetCreditAttempt, ResetCreditOutcome } from "../../src/lib/codex-rate-limit-reset"
import type { SettingsAccount, SettingsAgent } from "../../src/lib/settings-bridge"
import { client } from "./client"

export type { SettingsAccount, SettingsAgent } from "../../src/lib/settings-bridge"
export const ACCOUNT_CHANGED = "settings:account-changed"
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
export function useSettingsAccount() {
  return useStore(accountPreview, (state) => state.account)
}
export function useSettingsAgent(): SettingsAgent {
  return { name: "Codex", version: "0.174.0", authMethods: client.state.agent?.authMethods ?? [], actions: [] }
}
export async function requestSignIn(): Promise<void> {
  if (mode === "signingIn") return new Promise(() => {})
  if (mode === "error") throw new Error("模拟身份验证失败，请重试。")
  await resetAccount(true)
}
export async function requestSignOut(): Promise<void> {
  if (mode === "signingOut") return new Promise(() => {})
  if (mode === "error") throw new Error("模拟退出失败，请重试。")
  await resetAccount(false)
}
export async function requestActionResponse(): Promise<void> {}
export async function requestResetRateLimits(attempt: ResetCreditAttempt): Promise<ResetCreditOutcome> {
  if (mode === "resetAvailable" && attempt.accountKey === accountPreview.getState().account?.resetCredits?.accountKey) {
    const current = accountPreview.getState().account
    const limits = current?.rateLimits
    if (!current || !limits) return "nothingToReset"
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
    return "reset"
  }
  return "noCredit"
}
export function serveSettingsBridge(): () => void {
  return () => {}
}
