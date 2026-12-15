/** A failure as the enterprise library reports it from a call, the status and an event. */
export interface EnterpriseError {
  code: string
  message: string
}

/** What the interface does about an enterprise failure. */
export type EnterpriseFailure = "signIn" | "network" | "busy" | "storage" | "service"

function coded(value: unknown): value is EnterpriseError {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    typeof value.code === "string" &&
    "message" in value &&
    typeof value.message === "string"
  )
}

/** The `error` field of the status and of an event: a coded failure or `null`. */
export function parseEnterpriseError(value: unknown): EnterpriseError | null {
  if (value === null) return null
  if (!coded(value)) throw new Error("Invalid enterprise error")
  return value
}

/**
 * The answer to a failure, chosen by its code. A cancelled sign-in needs none. A failure without
 * a gateway code, such as one raised by the interface itself, is a service failure.
 */
export function enterpriseFailure(reason: unknown): EnterpriseFailure | null {
  switch (coded(reason) ? reason.code : undefined) {
    case "cancelled":
      return null
    case "unauthorized":
      return "signIn"
    case "httpConnectionFailed":
      return "network"
    case "rateLimitExceeded":
    case "serverOverloaded":
      return "busy"
    case "storageUnavailable":
      return "storage"
    default:
      return "service"
  }
}
