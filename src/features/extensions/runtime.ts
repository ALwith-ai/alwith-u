import * as sdk from "@alwith/module-extension"
import * as dom from "@alwith/module-extension/dom"
import { createCommonJsEvaluator, type ExtensionRuntime } from "@alwith/module-extension/host"
import * as legacy from "@alwith/module-extension/legacy"
import * as plugin from "@alwith/module-extension/plugin"
import { mountReact } from "@alwith/module-extension/react"
import { createTauriExtensionRuntime } from "@alwith/module-extension/tauri"
import {
  createTauriDialogs,
  createTauriExternalLinks,
  createTauriHttp,
  createTauriNotifications
} from "@alwith/module-extension/tauri/capabilities"
import { getCurrentWindow } from "@tauri-apps/api/window"
import * as React from "react"
import * as reactDom from "react-dom/client"
import * as jsxDevRuntime from "react/jsx-dev-runtime"
import * as jsxRuntime from "react/jsx-runtime"

import { commands } from "@/bindings"
import { bindDrivePluginData } from "@/features/drive/plugin-bridge"
import { reportBackgroundError } from "@/lib/background-errors"
import i18n from "@/lib/i18n"

import { version as hostVersion } from "../../../package.json"
import { extensionApiSupport } from "./api-support"
import { ensureBundledExtensions } from "./bundled"
import { createHostCapabilities } from "./capabilities"
import { commonCapabilities } from "./capabilities/common"
import { createLegacyHost, createPluginHost } from "./legacy/host"
import { legacyModule } from "./legacy/module"
import { createExtensionStartup } from "./startup-service"
import * as extensionUi from "./ui"

let runtime: ExtensionRuntime | undefined

export function reportExtensionError(error: unknown): void {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String(error.message)
        : String(error)
  reportBackgroundError("extension-runtime", error, { message })
}

export function getRuntime(): ExtensionRuntime {
  runtime ??= createTauriExtensionRuntime({
    ...extensionApiSupport,
    host: { id: "alwith-u", version: hostVersion },
    capabilities: {
      ...commonCapabilities,
      [plugin.pluginHostCapability.id]: createPluginHost(),
      [legacy.legacyHostCapability.id]: createLegacyHost((id) =>
        runtime?.snapshot().native?.installations.find((item) => item.id === id)
      ),
      ...createHostCapabilities((id) => {
        if (!runtime) throw new Error("Extension runtime is not initialized")
        return runtime.snapshot().native?.installations.find((item) => item.id === id)
      }, reportExtensionError),
      [sdk.httpCapability.id]: createTauriHttp({
        allowUrl: (url) =>
          (url.origin === "https://api.alwith.ai" && url.pathname.startsWith("/service/")) ||
          (url.origin === "https://api-tc-dev.alwith.ai" && url.pathname.startsWith("/api/"))
      }),
      [sdk.notificationsCapability.id]: createTauriNotifications({ language: () => i18n.language }),
      [sdk.externalLinksCapability.id]: createTauriExternalLinks({ allowUrl: () => true }),
      [sdk.dialogsCapability.id]: createTauriDialogs({ language: () => i18n.language })
    },
    contributions: {
      commands: "1.0.0",
      settings: "1.0.0",
      surfaces: "1.0.0",
      topBar: "1.0.0",
      navigation: "1.0.0",
      statusBar: "1.0.0",
      settingsPages: "1.0.0"
    },
    evaluate: async (source) => {
      const factory = await createCommonJsEvaluator({
        "@alwith/u-extension-ui": extensionUi,
        "@alwith/module-extension": sdk,
        "@alwith/module-extension/dom": dom,
        "@alwith/module-extension/legacy": legacyModule,
        "@alwith/module-extension/plugin": plugin,
        "@alwith/module-extension/react": { mountReact },
        react: React,
        "react/jsx-runtime": jsxRuntime,
        "react/jsx-dev-runtime": jsxDevRuntime,
        "react-dom/client": reactDom
      })(source)
      return (context) => {
        const extension = factory(context)
        if (
          context.manifest.id !== "yup-kb" ||
          getCurrentWindow().label !== "main" ||
          !runtime
            ?.snapshot()
            .native?.installations.some((item) => item.id === "yup-kb" && item.source === "legacy:alwith-u")
        )
          return extension
        return {
          async onload() {
            // Let legacy import seed its original configuration before applying the Drive projection.
            await extension.onload?.()
            context.cancellation.throwIfAborted()
            context.own(bindDrivePluginData(context.data, context.manifest.dataSchemaVersion))
          },
          onunload: () => extension.onunload?.()
        }
      }
    }
  })
  return runtime
}

/** The runtime belongs to the WebView, not a React mount or the selected chat. */
export const startExtensionRuntime = createExtensionStartup(getRuntime, async (current) => {
  if (getCurrentWindow().label === "main") await ensureBundledExtensions(current, await commands.extensionBundles())
})

if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void runtime?.dispose().catch(reportExtensionError)
  })
