import { invoke } from "@tauri-apps/api/core"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { closeMachineWindow, type Machine, openMachineWindow } from "@/features/machines/machine"

import { SettingRow } from "./shared"

const report = (error: unknown) => void toast.error(String(error))

/** The other machines this computer runs agents on, each added by the one line it shows. */
export function MachinesRow() {
  const { t } = useTranslation()
  const [machines, setMachines] = useState<Machine[]>([])
  const [line, setLine] = useState("")
  useEffect(() => {
    void invoke<Machine[]>("machines_list").then(setMachines).catch(report)
  }, [])
  return (
    <>
      <SettingRow title={t("settings.machines")} desc={t("settings.machinesDesc")} aligned>
        <form
          className="flex w-full items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void invoke<Machine[]>("machines_add", { line })
              .then((next) => {
                setMachines(next)
                setLine("")
              })
              .catch(report)
          }}
        >
          <Input
            className="min-w-0 flex-1"
            aria-label={t("settings.machineAddress")}
            placeholder="wss://"
            value={line}
            onChange={(event) => setLine(event.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={line.trim() === ""}>
            {t("settings.machineAdd")}
          </Button>
        </form>
      </SettingRow>
      {machines.map((machine) => (
        <SettingRow key={machine.id} title={machine.name} desc={machine.address} aligned>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void openMachineWindow(machine).catch(report)}>
              {t("actions.open")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void closeMachineWindow(machine.id)
                  .then(() => invoke<Machine[]>("machines_remove", { id: machine.id }))
                  .then(setMachines)
                  .catch(report)
              }
            >
              {t("settings.machineRemove")}
            </Button>
          </div>
        </SettingRow>
      ))}
    </>
  )
}
