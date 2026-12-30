import type { DesktopUpdateErrorHandler } from "@alwith/module-desktop-shell/react"
import { toast } from "sonner"

import { logBackgroundError, reportActionError } from "./background-errors"
import i18n from "./i18n"

export function updateErrorHandler(source: "sidebar" | "about"): DesktopUpdateErrorHandler {
  return (error, failure) => {
    const context = `${source}/update`
    if (!failure) return reportActionError(context, error)
    logBackgroundError(`${context} phase=${failure.phase} target=${failure.version}`, error)
    toast.error(i18n.t("updater.installFailed"))
  }
}
