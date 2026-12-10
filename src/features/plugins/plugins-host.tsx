// U behind the chat module's plugin catalog: its strings and theme, files and links through the
// desktop, U's bundled skill icons, and toasts for what the catalog reports.
import { type PluginsHost, PluginsProvider } from "@alwith/module-chat/plugins"
import { dirname } from "@alwith/module-fs"
import { commands as fs } from "@alwith/module-fs/commands"
import { createTauriAdapter } from "@alwith/module-fs/tauri"
import { convertFileSrc } from "@tauri-apps/api/core"
import { type ReactNode, useMemo } from "react"
import { toast } from "sonner"

import { useTheme } from "@/components/theme-provider"
import { useChatStrings } from "@/lib/chat-strings"
import { client } from "@/lib/client"
import { copyText } from "@/lib/clipboard"
import { openExternal, openLocalPath, revealInFileManager } from "@/lib/open"
import { text } from "@/lib/text"

import { pluginsStore } from "./instance"
import { SkillIcon } from "./skill-icon"

const reportError = (error: unknown): void => {
  toast.error(text(error))
}

/** A skill file read through the shared filesystem plugin, scoped to its own directory. */
export async function readSkillFile(path: string): Promise<string> {
  const root = await fs.workspaceOpen({ path: dirname(path) })
  const adapter = createTauriAdapter({ root, watch: false })
  return new TextDecoder("utf-8", { fatal: true }).decode(await adapter.readFile(path))
}

export function PluginsHostProvider({ children }: { children: ReactNode }) {
  const strings = useChatStrings()
  const { resolvedTheme } = useTheme()
  const host = useMemo(
    (): PluginsHost => ({
      ...strings,
      theme: resolvedTheme,
      openLink: (url) => {
        openExternal(url).catch(reportError)
      },
      assetUrl: convertFileSrc,
      readFile: readSkillFile,
      openPath: openLocalPath,
      revealPath: revealInFileManager,
      copyText,
      SkillIcon,
      notify: (message) => {
        toast.success(message)
      },
      reportError
    }),
    [strings, resolvedTheme]
  )
  return (
    <PluginsProvider host={host} client={client} store={pluginsStore}>
      {children}
    </PluginsProvider>
  )
}
