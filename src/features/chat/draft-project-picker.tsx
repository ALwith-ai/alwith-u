// ALwith Desktop's DraftProjectPicker reduced: the empty draft's project capsule. Shows the
// draft's folder name (or "Select project"), lists recent projects, and offers the folder
// dialog. The host prepares the default workspace when no previous project was selected.
import { QUICK_CHATS_GROUP, sessionGroup } from "@alwith/module-chat/client"
import { open as openDialog } from "@tauri-apps/plugin-dialog"
import { FolderClosedIcon, FolderPlusIcon, XIcon } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Pane } from "@/components/alwith-ui/pane"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { client, useApp } from "@/lib/client"
import { basename } from "@/lib/path"
import { cn } from "@/lib/utils"

export async function chooseFolder(defaultPath: string | null): Promise<string | null> {
  const picked = await openDialog({ directory: true, multiple: false, defaultPath: defaultPath ?? undefined })
  return typeof picked === "string" ? picked : null
}

export function DraftProjectPicker({
  cwd,
  projectId,
  recentProjects,
  onChange,
  disabled = false,
  preparing = false
}: {
  cwd: string | null
  projectId?: string
  recentProjects: string[]
  onChange: (cwd: string | null, projectId?: string) => void
  disabled?: boolean
  preparing?: boolean
}) {
  const { t } = useTranslation()
  const context = useApp((state) => state.projectContext)
  const [defaultCwd, setDefaultCwd] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void client
      .connect()
      .then(() => client.refreshProjectContext(true))
      .then((context) => context.chatDirectory)
      .then(
        (path) => {
          if (active) setDefaultCwd(path)
        },
        (error) => {
          if (active) toast.error(String(error))
        }
      )
    return () => {
      active = false
    }
  }, [])
  const projects = useMemo(() => {
    const registered = (context?.projects ?? []).map((project) => ({
      key: `project:${project.id}`,
      projectId: project.id,
      cwd: project.roots[0]!.path,
      name: project.name
    }))
    const directories = [...new Set([...(cwd !== null ? [cwd] : []), ...recentProjects])]
      .filter((path) => !context?.projects.some((project) => project.roots.some((root) => root.path === path)))
      .filter(
        (path) => path !== defaultCwd && (!context || sessionGroup(context, { cwd: path }).id !== QUICK_CHATS_GROUP)
      )
      .map((path) => ({ key: `directory:${path}`, projectId: undefined, cwd: path, name: basename(path) }))
    return [...registered, ...directories]
  }, [cwd, recentProjects, defaultCwd, context])
  const hasProject = cwd !== null && (projectId !== undefined || cwd !== defaultCwd)
  const selected = projects.find((project) =>
    projectId !== undefined ? project.projectId === projectId : project.cwd === cwd
  )
  const workOutsideProject = (): void => {
    if (defaultCwd === null) throw new Error("The default draft directory is not ready")
    onChange(null)
  }
  return (
    <DropdownMenu>
      <div
        aria-busy={preparing}
        className={cn(
          "chat-project-picker group/project inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full",
          hasProject ? "ps-2 text-foreground" : "text-foreground/65"
        )}
      >
        {hasProject && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="relative size-4 rounded-full p-0 hover:bg-transparent dark:hover:bg-transparent"
            aria-label={t("chat.draft.workOutsideProject")}
            title={t("chat.draft.workOutsideProject")}
            disabled={disabled || defaultCwd === null}
            onClick={workOutsideProject}
          >
            <FolderClosedIcon className="size-4 group-hover/project:opacity-0" />
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-muted-foreground text-background opacity-0 group-hover/project:opacity-100">
              <XIcon className="size-3" />
            </span>
          </Button>
        )}
        <DropdownMenuTrigger
          render={
            <Button
              disabled={disabled}
              variant="ghost"
              size="sm"
              className={cn(
                "h-7 min-w-0 shrink gap-1.5 rounded-full py-0 text-sm font-normal text-inherit hover:bg-transparent aria-expanded:bg-transparent dark:hover:bg-transparent",
                hasProject ? "ps-0 pe-2" : "px-2"
              )}
            />
          }
        >
          {!hasProject && <FolderClosedIcon className="size-4" />}
          <span className="truncate">
            {hasProject ? (selected?.name ?? basename(cwd)) : t("chat.draft.selectProject")}
          </span>
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent side="top" align="start" className="w-72 overflow-hidden">
        {projects.length > 0 && (
          <>
            <Pane className="flex-none [&>[data-slot=scroll-area-scrollbar]]:-me-1" viewportClassName="max-h-64 pe-0">
              <DropdownMenuRadioGroup
                value={hasProject ? (selected?.key ?? "") : ""}
                onValueChange={(key) => {
                  const project = projects.find((entry) => entry.key === key)
                  if (!project) throw new Error("Selected project is missing")
                  onChange(project.cwd, project.projectId)
                }}
              >
                {projects.map((project) => (
                  <DropdownMenuRadioItem
                    key={project.key}
                    value={project.key}
                    title={project.cwd}
                    closeOnClick
                    disabled={disabled}
                  >
                    <FolderClosedIcon />
                    <span className="truncate">{project.name}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </Pane>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={disabled}
            onClick={() => {
              void chooseFolder(cwd).then((path) => {
                if (path !== null) onChange(path)
              })
            }}
          >
            <FolderPlusIcon />
            {t("chat.draft.newProject")}
          </DropdownMenuItem>
          {defaultCwd !== null && hasProject && (
            <DropdownMenuItem onClick={workOutsideProject} disabled={disabled}>
              <XIcon />
              {t("chat.draft.workOutsideProject")}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
