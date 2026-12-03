import {
  type AccountReadResponse,
  type CodexClient,
  codexExtensionCapabilities,
  type RateLimitsResponse
} from "@alwith/module-chat/client"

type CreditSummary = NonNullable<RateLimitsResponse["rateLimitResetCredits"]>
export type ResetCredit = NonNullable<CreditSummary["credits"]>[number]
export type ResetCredits = { availableCount: number; credits: ResetCredit[] | null; accountKey: string }
export type ResetCreditAttempt = { accountKey: string; idempotencyKey: string; creditId?: string }
export type ResetCreditOutcome = "reset" | "nothingToReset" | "noCredit" | "alreadyRedeemed"

// The installed shared client and the connected adapter can be upgraded independently.
type ResetClient = {
  readRateLimitsResponse(): Promise<RateLimitsResponse>
  consumeRateLimitResetCredit(params: Omit<ResetCreditAttempt, "accountKey">): Promise<{ outcome: ResetCreditOutcome }>
}

export function rateLimitResetClient(client: Pick<CodexClient, "state"> & Partial<ResetClient>): ResetClient | null {
  const capabilities = codexExtensionCapabilities(client.state.agent)
  if (
    "rateLimitReset" in capabilities &&
    capabilities.rateLimitReset === true &&
    typeof client.readRateLimitsResponse === "function" &&
    typeof client.consumeRateLimitResetCredit === "function"
  ) {
    return {
      readRateLimitsResponse: client.readRateLimitsResponse.bind(client),
      consumeRateLimitResetCredit: client.consumeRateLimitResetCredit.bind(client)
    }
  }
  return null
}

export function resetCreditsOf(account: AccountReadResponse, response: RateLimitsResponse): ResetCredits | null {
  const summary = response.rateLimitResetCredits
  if (account.account?.type !== "chatgpt" || summary == null) return null
  const accountId = response.accountId ?? account.workspaceRouting?.chatgptAccountId
  const userId = account.userId ?? account.account.email
  if (!accountId && !userId) return null
  return {
    accountKey: JSON.stringify([accountId, userId, account.account.workspaceName]),
    availableCount: Number(summary.availableCount),
    credits:
      summary.credits?.filter((credit) => credit.status === "available" && credit.resetType === "codexRateLimits") ??
      null
  }
}
