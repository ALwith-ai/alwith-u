import { type SettingsHost, SettingsHostProvider } from "@alwith/module-chat/settings"
import type { ReactNode } from "react"
import { toast } from "sonner"

import { logBackgroundError } from "@/lib/background-errors"
import i18n from "@/lib/i18n"
import { openExternal } from "@/lib/open"
import { text } from "@/lib/text"

/** Provider failures are also kept in U's background error log. */
export function logProviderError(operation: string, message: string): void {
  logBackgroundError(`providers/${operation}`, message)
}

const reportError = (error: unknown): void => {
  toast.error(text(error))
}

const host: SettingsHost = {
  t: (key, values) => i18n.t(key, { ...values, ns: "alwithChat" }),
  openLink: (url) => {
    openExternal(url).catch(reportError)
  },
  notify: (message) => {
    toast.success(message)
  },
  reportError
}

/** U's host for the chat module's provider settings: the module's strings, with toasts for results and failures. */
export function ProviderSettingsHost({ children }: { children: ReactNode }) {
  return <SettingsHostProvider host={host}>{children}</SettingsHostProvider>
}
