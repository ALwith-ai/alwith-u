import { logEnterpriseError } from "./enterprise-diagnostics"

interface EnterpriseEventHost {
  account(): string | null
  status(): Promise<unknown>
  refreshModels(): Promise<void>
  /** A failure to present: the coded error of an event or a failed call, or `null` when the event has none. */
  failed(reason: unknown): void
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
/** Events may remain queued after account changes, including same-user reauthentication. */
export function createEnterpriseEventHandler(host: EnterpriseEventHost) {
  return async (value: unknown): Promise<void> => {
    if (
      !record(value) ||
      typeof value.accountId !== "string" ||
      typeof value.generation !== "number" ||
      !Number.isSafeInteger(value.generation) ||
      value.generation < 0
    )
      return
    if (
      ![
        "enterpriseConfigurationFailed",
        "enterpriseAuthorizationChanged",
        "enterpriseLoginCompleted",
        "enterpriseRenewalStatus",
        "enterpriseEventStreamInterrupted"
      ].includes(String(value.type))
    )
      return
    const account = host.account()
    if (value.accountId !== account) return
    try {
      const status = await host.status()
      if (host.account() !== account || !record(status) || status.generation !== value.generation) return
      if (value.type === "enterpriseConfigurationFailed") {
        logEnterpriseError(`event/${value.type} generation=${value.generation}`, value.error ?? value)
        host.failed(value.error ?? null)
      } else {
        if (value.error || value.type === "enterpriseEventStreamInterrupted") {
          logEnterpriseError(`event/${String(value.type)} generation=${value.generation}`, value.error ?? value)
          host.failed(value.error ?? null)
        }
        await host.refreshModels()
      }
    } catch (reason) {
      logEnterpriseError(`event-refresh/${String(value.type)} generation=${value.generation}`, reason)
      if (host.account() === account) host.failed(reason)
    }
  }
}
