import type { PluginDetail, PluginSummary } from "@alwith/module-chat/client"
import { type ReactNode, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { useStore } from "zustand"

import { toolboxDialogClassName } from "@/components/alwith-ui/toolbox-layout"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"

import type { PluginAppTool } from "./app-tools"
import { pluginsStore } from "./instance"
import { PluginIconTile } from "./plugin-icon"

type PluginApp = PluginDetail["apps"][number]

export function PluginAppDialog({
  app,
  plugin,
  connection,
  onClose
}: {
  app: PluginApp | null
  plugin: PluginSummary
  connection: ReactNode
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={app !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={`${toolboxDialogClassName} gap-5 sm:max-w-2xl`}>
        {app && (
          <>
            <DialogHeader className="shrink-0 gap-3 pe-8">
              <PluginIconTile name={plugin.name} info={plugin.interface} className="size-10" />
              <DialogTitle className="break-words">
                {app.name} <span className="font-normal text-muted-foreground">{t("plugins.detail.app")}</span>
              </DialogTitle>
              {app.description && <DialogDescription className="sr-only">{app.description}</DialogDescription>}
            </DialogHeader>
            <AppTools key={app.id} app={app} connection={connection} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AppTools({ app, connection }: { app: PluginApp; connection: ReactNode }) {
  const { t } = useTranslation()
  const read = useStore(pluginsStore, (state) => state.readAppTools)
  const [attempt, setAttempt] = useState(0)
  const [tools, setTools] = useState<PluginAppTool[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void read(app.id).then(
      (result) => {
        if (active) setTools(result)
      },
      () => {
        if (active) setFailed(true)
      }
    )
    return () => {
      active = false
    }
  }, [app.id, read, attempt])

  if (failed || tools?.length === 0) {
    return (
      <div className="space-y-3 text-sm text-muted-foreground">
        <p role={failed ? "alert" : "status"}>
          {t(failed ? "plugins.detail.appToolsError" : "plugins.detail.appToolsEmpty")}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {failed && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFailed(false)
                setAttempt((value) => value + 1)
              }}
            >
              {t("plugins.loadError.retry")}
            </Button>
          )}
          {connection}
        </div>
      </div>
    )
  }
  if (!tools) {
    return (
      <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner aria-hidden="true" />
        {t("plugins.detail.appToolsLoading")}
      </div>
    )
  }

  const groups = [
    { key: "write", label: t("plugins.detail.appToolsWrite"), tools: tools.filter((tool) => !tool.isReadOnly) },
    { key: "read", label: t("plugins.detail.appToolsRead"), tools: tools.filter((tool) => tool.isReadOnly) }
  ].filter((group) => group.tools.length > 0)
  return (
    <div className="min-h-0 overflow-y-auto overscroll-contain rounded-xl border">
      <Accordion multiple defaultValue={groups.map(({ key }) => key)}>
        {groups.map((group) => (
          <AccordionItem key={group.key} value={group.key}>
            <AccordionTrigger className="px-4 py-3 text-base hover:no-underline">
              <span>
                {group.label} <span className="ms-1 font-normal text-muted-foreground">{group.tools.length}</span>
              </span>
            </AccordionTrigger>
            <AccordionContent className="pb-0">
              <dl className="divide-y">
                {group.tools.map((tool) => (
                  <div
                    key={tool.name}
                    className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 px-4 py-3 leading-6"
                  >
                    <dt className="font-medium break-words">{tool.name}</dt>
                    <dd className="break-words text-muted-foreground">{tool.description}</dd>
                  </div>
                ))}
              </dl>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </div>
  )
}
