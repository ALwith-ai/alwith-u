import { QRCodeSVG } from "qrcode.react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { usePlatformAuth } from "@/features/auth/store"
import { openMachineWindow } from "@/features/machines/machine"
import {
  createSandbox,
  listSandboxes,
  removeSandbox,
  type Sandbox,
  sandboxMachine
} from "@/features/machines/sandboxes"

import { SettingRow } from "./shared"

const report = (error: unknown) => void toast.error(error instanceof Error ? error.message : String(error))

/** The account's sandboxes in the cloud: each is a machine of its own that this computer and a phone pair with. */
export function SandboxesRow() {
  const { t } = useTranslation()
  const account = usePlatformAuth((state) => state.user?.user_uuid)
  /** Null until the account's sandboxes were answered: where they are not offered, nothing is shown. */
  const [sandboxes, setSandboxes] = useState<Sandbox[] | null>(null)
  const [name, setName] = useState("")
  const [pending, setPending] = useState(false)
  /** The sandbox whose pairing code is shown. */
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    setSandboxes(null)
    if (account === undefined) return
    let disposed = false
    void listSandboxes()
      .then((listed) => {
        if (!disposed) setSandboxes(listed)
      })
      .catch((error: unknown) => console.warn("[sandboxes] not listed", error))
    return () => {
      disposed = true
    }
  }, [account])
  if (sandboxes === null) return null
  const replace = (next: Sandbox) => setSandboxes(sandboxes.map((known) => (known.id === next.id ? next : known)))
  const work = (operation: Promise<void>) => {
    setPending(true)
    void operation.catch(report).finally(() => setPending(false))
  }
  return (
    <>
      <SettingRow title={t("settings.sandboxes")} desc={t("settings.sandboxesDesc")} aligned>
        <form
          className="flex w-full items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            work(
              createSandbox(name.trim()).then((made) => {
                setSandboxes([...sandboxes, made])
                setName("")
              })
            )
          }}
        >
          <Input
            className="min-w-0 flex-1"
            aria-label={t("settings.sandboxName")}
            placeholder={t("settings.sandboxName")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={pending || name.trim() === ""}>
            {t("settings.sandboxAdd")}
          </Button>
        </form>
      </SettingRow>
      {sandboxes.map((sandbox) => (
        <SettingRow
          key={sandbox.id}
          title={sandbox.name}
          desc={t(sandbox.state === "stopped" ? "settings.sandboxStopped" : "settings.sandboxRunning")}
          aligned
        >
          <div className="flex w-full flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  work(
                    sandboxMachine(sandbox).then(({ sandbox: serving, machine }) => {
                      replace(serving)
                      return openMachineWindow(machine)
                    })
                  )
                }
              >
                {t("actions.open")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                aria-expanded={shown === sandbox.id}
                onClick={() => {
                  if (shown === sandbox.id) return setShown(null)
                  // A phone pairs with what serves: a stopped sandbox is run first.
                  work(
                    sandboxMachine(sandbox).then(({ sandbox: serving }) => {
                      replace(serving)
                      setShown(serving.id)
                    })
                  )
                }}
              >
                {t("settings.hostingCode")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() =>
                  work(
                    removeSandbox(sandbox).then(() => {
                      setSandboxes(sandboxes.filter((known) => known.id !== sandbox.id))
                    })
                  )
                }
              >
                {t("settings.sandboxRemove")}
              </Button>
            </div>
            {shown === sandbox.id && sandbox.invitation !== null && (
              <QRCodeSVG
                role="img"
                aria-label={t("settings.hostingCode")}
                size={180}
                marginSize={4}
                bgColor="transparent"
                fgColor="currentColor"
                value={sandbox.invitation}
              />
            )}
          </div>
        </SettingRow>
      ))}
    </>
  )
}
