import { FileTabs as SharedFileTabs, type FileTabsProps } from "@alwith/module-editor/tabs"
import { useContext } from "react"
import { createPortal } from "react-dom"

import { WorkspaceTabHostContext } from "./workspace-tab-host-context"
import "@alwith/module-tabs/styles.css"

export function FileTabs(props: FileTabsProps) {
  const host = useContext(WorkspaceTabHostContext)
  const tabs = <SharedFileTabs {...props} />
  return host ? createPortal(tabs, host) : tabs
}
