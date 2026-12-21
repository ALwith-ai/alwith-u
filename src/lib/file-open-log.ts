import { errorDetails, logBackgroundError } from "./background-errors"

// Mask home names before escaping paths, including native errors with JSON-escaped separators.
function mask(value: string): string {
  return value
    .replaceAll(/([/\\]|%5c|%2f)(Users|home)([/\\]+|%5c|%2f)(?:(?!%5c|%2f)[^/\\\r\n"<>])+/gi, "$1$2$3[user]")
    .replaceAll(/\?(?![/\\])[^\s"']*/g, "?[redacted]")
}

export function logFileOpenFailure(
  source: "link" | "chat" | "tree",
  stage: string,
  error: unknown,
  context: {
    path?: string
    root?: string | null
    inside?: boolean
    link?: "file-uri" | "absolute" | "relative"
    leadingDriveSlash?: boolean
    encodedSeparator?: boolean
  }
): void {
  const fields = Object.entries(context)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name}=${JSON.stringify(typeof value === "string" ? mask(value) : value)}`)
  logBackgroundError(
    "workspace-file-open",
    `source=${source} stage=${stage} ${fields.join(" ")} ${mask(errorDetails(error))}`
  )
}
