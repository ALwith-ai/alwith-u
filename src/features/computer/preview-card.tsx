import type { ComputerPreview_Serialize } from "@alwith/module-computer/commands"
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  LoaderCircleIcon,
  MonitorIcon,
  SquareIcon
} from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

import { computerActionKey } from "./action-label"
import { AgentCursor } from "./agent-cursor"
import { cursorArtwork } from "./cursor-artwork"

function WindowFrame({ preview }: { preview: ComputerPreview_Serialize }) {
  const { t } = useTranslation()
  const frame = preview.frame
  if (!frame)
    return (
      <div
        role="status"
        className="flex min-h-40 flex-col items-center justify-center gap-3 text-xs text-muted-foreground"
      >
        <MonitorIcon className="size-7 opacity-40" />
        <span>{t(preview.error ? "computer.preview.unavailable" : "computer.preview.waiting")}</span>
      </div>
    )
  return (
    <div className="relative mx-auto w-fit max-w-full">
      <img
        src={frame.image}
        alt={t("computer.preview.frame", { title: frame.title })}
        className="block max-h-[55vh] max-w-full object-contain"
      />
      {frame.cursor && (
        <span
          className="pointer-events-none absolute z-10"
          style={{
            left: `${frame.cursor.x * 100}%`,
            top: `${frame.cursor.y * 100}%`,
            transform: `translate(${(-cursorArtwork.hotspot[0] * cursorArtwork.size) / cursorArtwork.canvas}px, ${(-cursorArtwork.hotspot[1] * cursorArtwork.size) / cursorArtwork.canvas}px)`
          }}
        >
          <AgentCursor />
        </span>
      )}
    </div>
  )
}

export function ComputerPreviewCard({
  preview,
  stopping,
  status = null,
  onStop,
  onFocus
}: {
  preview: ComputerPreview_Serialize
  status?: "thinking" | "waitingUser" | null
  stopping: boolean
  onStop: () => void
  onFocus: () => void
}) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [position, setPosition] = useState({ x: 0, y: 0 })
  const drag = useRef<{
    pointer: number
    x: number
    y: number
    left: number
    top: number
    origin: typeof position
    bounds: DOMRect
    width: number
    height: number
  } | null>(null)
  const queued = preview.activity.phase === "queued"
  const title = preview.frame?.appName || t("computer.preview.title")
  const label =
    status === "waitingUser"
      ? t("computer.preview.waitingUser")
      : queued
        ? t("computer.preview.queued", {
            position: preview.activity.queuePosition
          })
        : preview.error
          ? t("computer.preview.unavailable")
          : status === "thinking"
            ? t("computer.preview.thinking")
            : preview.activity.refreshing
              ? t("computer.preview.refreshing")
              : null
  const focusDisabled =
    !preview.frame || !preview.activity.target || preview.activity.refreshing || preview.activity.phase !== "active"
  return (
    <section
      aria-label={t("computer.preview.title")}
      className="computer-preview ml-auto w-full max-w-72 shrink-0"
      style={{ transform: `translate(${position.x}px, ${position.y}px)` }}
    >
      <div className="group/preview relative ml-auto w-full max-w-72 overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
        <div
          onPointerDown={(event) => {
            if (event.button !== 0 || (event.target as Element).closest("button")) return
            const card = event.currentTarget.closest("section")!
            const rect = card.getBoundingClientRect()
            const bounds = card.parentElement!.parentElement!.getBoundingClientRect()
            drag.current = {
              pointer: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              left: rect.left,
              top: rect.top,
              origin: position,
              bounds,
              width: rect.width,
              height: rect.height
            }
            event.currentTarget.setPointerCapture(event.pointerId)
            event.preventDefault()
          }}
          onPointerMove={(event) => {
            const state = drag.current
            if (state?.pointer !== event.pointerId) return
            const left = Math.max(
              state.bounds.left + 8,
              Math.min(state.left + event.clientX - state.x, state.bounds.right - state.width - 8)
            )
            const top = Math.max(
              state.bounds.top + 8,
              Math.min(state.top + event.clientY - state.y, state.bounds.bottom - state.height - 8)
            )
            setPosition({
              x: state.origin.x + left - state.left,
              y: state.origin.y + top - state.top
            })
          }}
          onPointerUp={() => {
            drag.current = null
          }}
          onPointerCancel={() => {
            drag.current = null
          }}
          onLostPointerCapture={() => {
            drag.current = null
          }}
          className="relative z-20 flex h-7 shrink-0 cursor-grab touch-none items-center gap-0.5 bg-card/65 px-1.5 py-0.5 backdrop-blur-xl select-none active:cursor-grabbing"
        >
          <MonitorIcon className="size-3 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-[11px]">{title}</span>
          {!queued && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t(collapsed ? "computer.preview.expand" : "computer.preview.collapse")}
                    aria-expanded={!collapsed}
                    onClick={() => setCollapsed((v) => !v)}
                  >
                    {collapsed ? <ChevronDownIcon /> : <ChevronUpIcon />}
                  </Button>
                }
              />
              <TooltipContent>{t(collapsed ? "computer.preview.expand" : "computer.preview.collapse")}</TooltipContent>
            </Tooltip>
          )}
          {!queued && preview.frame && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("computer.preview.enlarge")}
                    onClick={() => setExpanded(true)}
                  >
                    <ArrowUpRightIcon />
                  </Button>
                }
              />
              <TooltipContent>{t("computer.preview.enlarge")}</TooltipContent>
            </Tooltip>
          )}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={stopping}
                  onClick={onStop}
                  aria-label={t(queued ? "computer.preview.cancelQueue" : "computer.preview.stop")}
                >
                  {stopping ? <LoaderCircleIcon className="motion-safe:animate-spin" /> : <SquareIcon />}
                </Button>
              }
            />
            <TooltipContent>{t(queued ? "computer.preview.cancelQueue" : "computer.preview.stop")}</TooltipContent>
          </Tooltip>
        </div>
        {!collapsed && (
          <Button
            variant="ghost"
            className="block h-auto w-full overflow-hidden rounded-none bg-muted/40 p-0 hover:bg-muted/40 disabled:opacity-100 [&_img]:max-h-44"
            disabled={focusDisabled}
            aria-label={
              preview.frame
                ? t("computer.preview.focus", { app: title })
                : t(preview.error ? "computer.preview.unavailable" : "computer.preview.waiting")
            }
            title={t("computer.preview.focus", { app: title })}
            onClick={onFocus}
          >
            <WindowFrame preview={preview} />
          </Button>
        )}
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{preview.frame?.title || t("computer.preview.live")}</DialogDescription>
          </DialogHeader>
          <Button
            variant="ghost"
            className="h-auto overflow-hidden rounded-xl border bg-muted/30 p-0 disabled:opacity-100"
            onClick={onFocus}
            disabled={focusDisabled}
            aria-label={
              preview.frame
                ? t("computer.preview.focus", { app: title })
                : t(preview.error ? "computer.preview.unavailable" : "computer.preview.waiting")
            }
          >
            <WindowFrame preview={preview} />
          </Button>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">{label ?? t(computerActionKey(preview.activity.action))}</span>
            <Button variant="outline" size="sm" disabled={stopping} onClick={onStop}>
              <SquareIcon />
              {t("computer.preview.stop")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
