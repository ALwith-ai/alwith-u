import { PluginDetailPage as CatalogDetailPage } from "@alwith/module-chat/plugins"
import type { ComponentProps } from "react"

import { PluginsHostProvider } from "./plugins-host"

/** One plugin's page outside the catalog page, over U's client, store and desktop. */
export function PluginDetailPage(props: ComponentProps<typeof CatalogDetailPage>) {
  return (
    <PluginsHostProvider>
      <CatalogDetailPage {...props} />
    </PluginsHostProvider>
  )
}
