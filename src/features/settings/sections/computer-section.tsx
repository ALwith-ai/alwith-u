import { commands } from "@alwith/module-computer/commands"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useComputerStatus } from "@/features/computer/computer-control"
import { enableComputer, reconnectComputer, stopComputer } from "@/features/computer/operations"
import { isMac } from "@/lib/platform"
import { text } from "@/lib/text"

import { SettingGroup, SettingRow } from "./shared"

export function ComputerSection() {
  const { t } = useTranslation()
  const { status, error: statusError } = useComputerStatus()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = pending || status?.phase === "verifying" || status?.phase === "stopping"
  const permitted = status?.permissions.accessibility && status.permissions.screenCapture
  const canReconnect = status?.phase === "failed" && status.available && status.permissions.supported && permitted
  const showPermissions = isMac() && status?.permissions.supported
  const description =
    showPermissions && !status.enabled && !permitted ? t("computer.permissionsRequired") : t("computer.description")
  const perform = async (operation: () => Promise<unknown>) => {
    setError(null)
    try {
      await operation()
    } catch (error) {
      setError(text(error))
    }
  }
  const toggle = async (enabled: boolean) => {
    setPending(true)
    try {
      await perform(enabled ? enableComputer : stopComputer)
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="space-y-6">
      <div>
        <SettingGroup>
          <SettingRow title={t("computer.title")} desc={description}>
            <Switch
              aria-label={t("computer.enable")}
              checked={status?.enabled === true}
              disabled={
                busy || (!status?.enabled && (!status?.available || !status.permissions.supported || !permitted))
              }
              onCheckedChange={(value) => void toggle(value)}
            />
          </SettingRow>
          {status && !status.permissions.supported && <p className="text-sm">{t("computer.unsupported")}</p>}
          {status && !status.available && <p className="text-sm">{t("computer.missing")}</p>}
          {showPermissions &&
            (["accessibility", "screenCapture"] as const).map((permission) => (
              <SettingRow
                key={permission}
                title={t(`computer.${permission}`)}
                desc={t(status.permissions[permission] ? "computer.granted" : "computer.notGranted")}
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void perform(() => commands.requestPermissions(permission, !status.permissions[permission]))
                  }
                >
                  {t(status.permissions[permission] ? "computer.openSettings" : "computer.grantPermissions")}
                </Button>
              </SettingRow>
            ))}
          {(status?.lastError || canReconnect) && (
            <div className="flex items-center justify-end gap-2 py-3">
              {status?.lastError && (
                <p role="alert" className="min-w-0 flex-1 text-sm break-words text-destructive">
                  {status.lastError}
                </p>
              )}
              {canReconnect && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setPending(true)
                    void perform(reconnectComputer).finally(() => setPending(false))
                  }}
                >
                  {pending ? t("computer.verifying") : t("computer.reconnect")}
                </Button>
              )}
            </div>
          )}
          {status?.diagnostics?.trim() && (
            <details className="py-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer">{t("computer.diagnostics")}</summary>
              <pre className="mt-2 max-h-48 overflow-auto break-all whitespace-pre-wrap">{status.diagnostics}</pre>
            </details>
          )}
          {(error || statusError) && (
            <p role="alert" className="text-sm text-destructive">
              {error ?? statusError}
            </p>
          )}
        </SettingGroup>
      </div>
    </div>
  )
}
