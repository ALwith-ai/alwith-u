import type { ReactNode } from "react"

import "./toolbox.css"

/** Shared catalog and detail geometry for plugins, skills and app extensions. */
export const toolboxContentClassName = "toolbox-content pb-8"
export function ToolboxPageHeader({ children }: { children: ReactNode }) {
  return (
    <div className="toolbox-content shrink-0 pt-8">
      <div
        className="toolbox-toolbar flex min-h-9 items-center [&>header]:w-full [&>nav]:w-full"
        data-plugin-page-header=""
      >
        {children}
      </div>
    </div>
  )
}
