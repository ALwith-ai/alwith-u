import { invoke } from "@tauri-apps/api/core"
import { writeText } from "@tauri-apps/plugin-clipboard-manager"
import { QRCodeSVG } from "qrcode.react"
import { useEffect, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { chooseFolder } from "@/lib/choose-folder"
import { settingsStore, updateSettings } from "@/lib/settings-store"

import { SettingRow } from "./shared"

/** A device let in: the line it pairs with is its alone, so it is taken back without the others noticing. */
type Device = { name: string; folder: string | null; connected: boolean; invitation: string }

/** What the host says is served: the devices let in, and why nothing is served when nothing is. */
type HostingStatus = { serving: boolean; devices: Device[]; error: string | null }

const subscribe = (notify: () => void) => settingsStore.subscribe(notify)
const read = () => settingsStore.get<boolean>("hosting.enabled") === true
const report = (error: unknown) => void toast.error(String(error))

/** Other devices run agents on this computer while this is on, each let in by itself. */
export function HostingRow() {
  const { t } = useTranslation()
  const enabled = useSyncExternalStore(subscribe, read)
  const [status, setStatus] = useState<HostingStatus | null>(null)
  const [pending, setPending] = useState(false)
  const [name, setName] = useState("")
  const [folder, setFolder] = useState<string | null>(null)
  /** The device whose pairing code is shown. */
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    let disposed = false
    const refresh = () =>
      void invoke<HostingStatus>("hosting_status")
        .then((next) => {
          if (!disposed) setStatus(next)
        })
        .catch((error: unknown) => {
          if (!disposed) setStatus({ serving: false, devices: [], error: String(error) })
        })
    refresh()
    // Devices come and go on their own; nothing announces them to this window.
    const timer = setInterval(refresh, 2000)
    return () => {
      disposed = true
      clearInterval(timer)
    }
  }, [enabled])
  const current = enabled ? status : null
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
              .catch(report)
              .finally(() => setPending(false))
          }}
        />
      </SettingRow>
      {current?.serving && (
        <SettingRow title={t("settings.hostingAddDevice")} desc={folder ?? t("settings.hostingWholeComputer")} aligned>
          <form
            className="flex w-full items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              const added = name.trim()
              void invoke<HostingStatus>("hosting_add_device", { name: added, folder })
                .then((next) => {
                  setStatus(next)
                  setShown(added)
                  setName("")
                  setFolder(null)
                })
                .catch(report)
            }}
          >
            <Input
              className="min-w-0 flex-1"
              aria-label={t("settings.hostingDeviceName")}
              placeholder={t("settings.hostingDeviceName")}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void chooseFolder(folder).then(setFolder).catch(report)}
            >
              {t("settings.hostingFolder")}
            </Button>
            <Button type="submit" variant="outline" size="sm" disabled={name.trim() === ""}>
              {t("settings.hostingAdd")}
            </Button>
          </form>
        </SettingRow>
      )}
      {current?.devices.map((device) => (
        <SettingRow
          key={device.name}
          title={device.name}
          desc={`${t(device.connected ? "settings.hostingConnected" : "settings.hostingNotConnected")} · ${device.folder ?? t("settings.hostingWholeComputer")}`}
          aligned
        >
          <div className="flex w-full flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                aria-expanded={shown === device.name}
                onClick={() => setShown(shown === device.name ? null : device.name)}
              >
                {t("settings.hostingCode")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void invoke<HostingStatus>("hosting_remove_device", { name: device.name })
                    .then(setStatus)
                    .catch(report)
                }
              >
                {t("settings.hostingRemove")}
              </Button>
            </div>
            {shown === device.name && (
              <>
                <QRCodeSVG
                  role="img"
                  aria-label={t("settings.hostingCode")}
                  size={180}
                  marginSize={4}
                  bgColor="transparent"
                  fgColor="currentColor"
                  value={device.invitation}
                />
                <div className="flex w-full items-center gap-2">
                  <Input
                    className="min-w-0 flex-1"
                    aria-label={t("settings.hostingAddress")}
                    value={device.invitation}
                    readOnly
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void writeText(device.invitation)
                        .then(() => toast(t("actions.copied")))
                        .catch(report)
                    }
                  >
                    {t("actions.copy")}
                  </Button>
                </div>
              </>
            )}
          </div>
        </SettingRow>
      ))}
      {current?.error && (
        <p role="alert" className="text-sm text-muted-foreground">
          {current.error}
        </p>
      )}
    </>
  )
}
