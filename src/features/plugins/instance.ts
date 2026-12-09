// The app owns HTTP marketplace reads; Codex continues to own local plugins and installation.
import { createPluginMarketplace, createPluginsStore, traceCatalogTo } from "@alwith/module-chat/plugins"
import { isTauri } from "@tauri-apps/api/core"
import { fetch } from "@tauri-apps/plugin-http"
import { info } from "@tauri-apps/plugin-log"

import { client } from "@/lib/client"

// Development builds time the catalog's requests in the application log.
if (import.meta.env.MODE === "development" && isTauri())
  traceCatalogTo((message) => void info(message).catch(console.error))

export const pluginMarketplace = createPluginMarketplace({
  readAuth: (refreshToken) => client.readPluginServiceAuth(refreshToken),
  fetch: (input, init) => fetch(input, { ...init, maxRedirections: 0, connectTimeout: 15_000 })
})
export const pluginsStore = createPluginsStore(client, pluginMarketplace, async (appId) => {
  if (!("readPluginAppTools" in client)) throw new Error("Plugin details require the main window")
  return client.readPluginAppTools(appId)
})
