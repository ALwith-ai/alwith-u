import { invoke } from "@tauri-apps/api/core"
import { writeText } from "@tauri-apps/plugin-clipboard-manager"
import { QRCodeSVG } from "qrcode.react"
import { useEffect, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { settingsStore, updateSettings } from "@/lib/settings-store"

import { SettingRow } from "./shared"

/** What the host says is served: the one line another device needs, and how many are connected now. */
type HostingStatus = { invitation: string | null; devices: number; error: string | null }

const subscribe = (notify: () => void) => settingsStore.subscribe(notify)
const read = () => settingsStore.get<boolean>("hosting.enabled") === true

/** Other devices run agents on this computer while this is on. */
export function HostingRow() {
  const { t } = useTranslation()
  const enabled = useSyncExternalStore(subscribe, read)
  const [status, setStatus] = useState<HostingStatus | null>(null)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let disposed = false
    const refresh = () =>
      void invoke<HostingStatus>("hosting_status")
        .then((next) => {
          if (!disposed) setStatus(next)
        })
        .catch((error: unknown) => {
          if (!disposed) setStatus({ invitation: null, devices: 0, error: String(error) })
        })
    refresh()
    // Devices come and go on their own; nothing announces them to this window.
    const timer = setInterval(refresh, 2000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [enabled])
  const shown = enabled ? status : null
  return (
    <>
      <SettingRow title={t("settings.hosting")} desc={t("settings.hostingDesc")}>
        <Switch
          aria-label={t("settings.hosting")}
          checked={enabled}
          disabled={pending}
          onCheckedChange={(value) => {
            setPending(true)
            void updateSettings({ "hosting.enabled": value })
              .then(() => invoke<HostingStatus>("hosting_apply"))
              .then(setStatus)
              .catch((error: unknown) => toast.error(String(error)))
              .finally(() => setPending(false))
          }}
        />
      </SettingRow>
      {shown?.invitation && (
        <SettingRow title={t("settings.hostingCode")} desc={t("settings.hostingCodeDesc")}>
          <QRCodeSVG
            role="img"
            aria-label={t("settings.hostingCode")}
            size={180}
            marginSize={4}
            bgColor="transparent"
            fgColor="currentColor"
            value={shown.invitation}
          />
        </SettingRow>
      )}
      {shown?.invitation && (
        <SettingRow
          title={t("settings.hostingAddress")}
          desc={t("settings.hostingDevices", { count: shown.devices })}
          aligned
        >
          <div className="flex w-full items-center gap-2">
            <Input
              className="min-w-0 flex-1"
              aria-label={t("settings.hostingAddress")}
              value={shown.invitation}
              readOnly
            />
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const invitation = shown.invitation
                if (invitation === null) throw new Error("No address to copy")
                void writeText(invitation)
                  .then(() => toast(t("actions.copied")))
                  .catch((error: unknown) => toast.error(String(error)))
              }}
            >
              {t("actions.copy")}
            </Button>
          </div>
        </SettingRow>
      )}
      {shown?.error && (
        <p role="alert" className="text-sm text-muted-foreground">
          {shown.error}
        </p>
      )}
    </>
  )
}
