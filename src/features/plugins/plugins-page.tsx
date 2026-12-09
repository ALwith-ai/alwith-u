import { PluginsPage as CatalogPage } from "@alwith/module-chat/plugins"
import type { ComponentProps } from "react"

import { PluginsHostProvider } from "./plugins-host"

/** The chat module's plugin and skill catalogs over U's client, store and desktop. */
export function PluginsPage(props: ComponentProps<typeof CatalogPage>) {
  return (
    <PluginsHostProvider>
      <CatalogPage {...props} />
    </PluginsHostProvider>
  )
}
