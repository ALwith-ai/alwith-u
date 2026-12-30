import { holdMachine } from "@/features/machines/machine"
import { MachineWindow } from "@/features/machines/machine-window"
import { bootstrapAuxWindow } from "@/lib/aux-window-bootstrap"

bootstrapAuxWindow({
  component: MachineWindow,
  logTag: "machine",
  toaster: true,
  restoreProject: false,
  setup: holdMachine
})
