// The app owns HTTP marketplace reads; Codex continues to own local plugins and installation.
import { createCodexPlugins, traceCatalogTo } from "@alwith/module-chat/plugins"
import { isTauri } from "@tauri-apps/api/core"
import { fetch } from "@tauri-apps/plugin-http"
import { info } from "@tauri-apps/plugin-log"

import { client } from "@/lib/client"

// Development builds time the catalog's requests in the application log.
if (import.meta.env.MODE === "development" && isTauri())
  traceCatalogTo((message) => void info(message).catch(console.error))

export const { marketplace: pluginMarketplace, store: pluginsStore } = createCodexPlugins(client, fetch)
