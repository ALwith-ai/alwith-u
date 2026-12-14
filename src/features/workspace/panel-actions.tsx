import { Maximize2, Minimize2, X } from "lucide-react"
import { type ReactNode, useContext } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

import { type PanelControls, PanelControlsContext } from "./panel-controls-context"

function PanelAction({
  label,
  pressed,
  onClick,
  children
}: {
  label: string
  pressed?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 hover:bg-foreground/10 aria-pressed:bg-muted aria-pressed:hover:bg-foreground/10"
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

export function PanelActions({
  controls,
  expandLabel,
  closeLabel,
  onClose
}: {
  controls?: PanelControls
  expandLabel?: string
  closeLabel: string
  onClose: () => void
}) {
  const { t } = useTranslation()
  const workspace = useContext(PanelControlsContext)
  const panel = controls ?? workspace
  return (
    <div className="flex shrink-0 items-center gap-1">
      {panel && (
        <PanelAction
          label={expandLabel ?? t(panel.expanded ? "workspace.exitViewMode" : "workspace.enterViewMode")}
          pressed={panel.expanded}
          onClick={panel.toggleExpanded}
        >
          {panel.expanded ? <Minimize2 /> : <Maximize2 />}
        </PanelAction>
      )}
      <PanelAction label={closeLabel} onClick={onClose}>
        <X />
      </PanelAction>
    </div>
  )
}
