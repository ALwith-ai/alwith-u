import { type SessionListHost, SessionListProvider } from "@alwith/module-chat/session-list"
import { type ReactNode, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { CollectionsProvider } from "@/features/collection/collections"
import { errorMessage } from "@/lib/background-errors"
import { openExternal } from "@/lib/open"

import { ProjectPathAction } from "./project-path-action"
import { SessionImageIcon } from "./session-image-icon"
import { sessionListClient } from "./session-list-client"

function SessionPathAction({ cwd, onOpened }: { cwd: string; onOpened: () => void }) {
  return <ProjectPathAction cwd={cwd} onOpened={onOpened} appearance="session" />
}

/**
 * U's strings, toasts and folder action for `@alwith/module-chat`'s session list, over the app's client.
 * Session rows carry collection actions, so the window's collections come with it.
 */
export function SessionListHostProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const language = i18n.language
  const host = useMemo(
    () =>
      ({
        t: (key, values) => i18n.t(key, { ...values, ns: "alwithChat" }),
        i18n: { language },
        PathAction: SessionPathAction,
        SessionMedia: SessionImageIcon,
        openLink: (url) => {
          openExternal(url).catch((error: unknown) => toast.error(errorMessage(error)))
        },
        reportError: (error) => toast.error(errorMessage(error))
      }) satisfies SessionListHost,
    [i18n, language]
  )
  return (
    <SessionListProvider host={host} client={sessionListClient}>
      <CollectionsProvider>{children}</CollectionsProvider>
    </SessionListProvider>
  )
}
