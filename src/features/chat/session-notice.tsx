import { CircleAlertIcon, LoaderCircleIcon } from "lucide-react"
import { type ReactNode, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/background-errors"
import { openSettingsWindow } from "@/lib/window-manager"

export function configureModels() {
  return openSettingsWindow("provider")
}

export type SessionIssue = {
  title: string
  description: string
  detail?: string | null
  label: string
  run: () => void | Promise<void>
  alternative?: ReactNode
}

export function ModelSwitchNotice({ model }: { model?: string }) {
  const { t } = useTranslation()
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-6" data-session-notice>
      <div className="session-notice-card" role="status" aria-busy="true">
        <LoaderCircleIcon className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t("chat.recovery.switching")}</p>
          {model && (
            <p className="mt-0.5 text-[13px] text-muted-foreground">{t("chat.recovery.switchingHint", { model })}</p>
          )}
        </div>
      </div>
    </div>
  )
}

export function SessionNotice({ issue, disabled }: { issue: SessionIssue; disabled?: boolean }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const pending = useRef(false)
  async function run() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFailure(null)
    try {
      await issue.run()
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-6" data-session-notice>
      <div className="session-notice-card" role="alert" aria-busy={busy}>
        <CircleAlertIcon className="size-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-medium">{issue.title}</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">{issue.description}</p>
          {failure && <p className="text-destructive">{failure}</p>}
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-1">
          {issue.detail && (
            <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? t("actions.showLess") : t("chat.recovery.details")}
            </Button>
          )}
          {issue.alternative}
          <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => void run()}>
            {issue.label}
          </Button>
        </div>
        {expanded && issue.detail && (
          <pre className="max-h-28 min-w-0 basis-full overflow-auto border-t pt-2 text-xs whitespace-pre-wrap text-muted-foreground">
            {issue.detail}
          </pre>
        )}
      </div>
    </div>
  )
}
