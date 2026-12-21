import { afterEach, expect, test, vi } from "bun:test"

import type { PluginSummary } from "@alwith/module-chat/client"
import { PluginIcon as CatalogIcon, pluginIconSrc } from "@alwith/module-chat/plugins"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { type ComponentProps, createElement } from "react"

import { must } from "@/lib/__tests__/must"

import { PluginsHostProvider } from "../plugins-host"

const theme = vi.hoisted(() => ({ resolvedTheme: "light" }))
await vi.mock("@/components/theme-provider", () => ({ useTheme: () => theme }))
await vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`
}))
afterEach(cleanup)

function PluginIcon(props: ComponentProps<typeof CatalogIcon>) {
  return createElement(PluginsHostProvider, null, createElement(CatalogIcon, props))
}

test("official catalog logos override local icons and follow the app theme", () => {
  const light = "https://files.openai.com/content?id=light"
  const dark = "https://files.openai.com/content?id=dark"
  const info: NonNullable<PluginSummary["interface"]> = {
    displayName: null,
    shortDescription: null,
    longDescription: null,
    developerName: null,
    category: null,
    capabilities: [],
    websiteUrl: null,
    privacyPolicyUrl: null,
    termsOfServiceUrl: null,
    defaultPrompt: null,
    brandColor: null,
    composerIcon: "/Users/test/.codex/plugins/icon.svg",
    composerIconUrl: null,
    logo: "/Users/test/.codex/plugins/logo.svg",
    logoDark: null,
    logoUrl: light,
    logoUrlDark: dark,
    screenshots: [],
    screenshotUrls: []
  }
  const view = render(createElement(PluginIcon, { name: "alpha", info }))
  expect(view.container.querySelector("img")).toHaveAttribute("src", light)
  theme.resolvedTheme = "dark"
  view.rerender(createElement(PluginIcon, { name: "alpha", info }))
  expect(view.container.querySelector("img")).toHaveAttribute("src", dark)
  theme.resolvedTheme = "light"
  view.rerender(
    createElement(PluginIcon, {
      name: "alpha",
      info: { ...info, logoUrl: null, logoUrlDark: null, composerIconUrl: light }
    })
  )
  expect(view.container.querySelector("img")).toHaveAttribute("src", light)
  for (const resolvedTheme of ["light", "dark"]) {
    theme.resolvedTheme = resolvedTheme
    for (const remoteFields of [
      { logoUrl: light, logoUrlDark: null, composerIconUrl: null },
      { logoUrl: null, logoUrlDark: dark, composerIconUrl: null },
      { logoUrl: null, logoUrlDark: null, composerIconUrl: light }
    ]) {
      view.rerender(
        createElement(PluginIcon, {
          name: "alpha",
          info: { ...info, ...remoteFields, logoDark: "/Users/test/.codex/plugins/dark.svg" }
        })
      )
      expect(view.container.querySelector("img")).toHaveAttribute("src", remoteFields.logoUrlDark ?? light)
    }
  }
  theme.resolvedTheme = "light"

  fireEvent.error(must(view.container.querySelector("img"), "plugin logo"))
  expect(view.container.querySelector("img")).toBeNull()
  expect(view.container.querySelector("use")).toHaveAttribute("href", pluginIconSrc("alpha"))
  view.rerender(
    createElement(PluginIcon, { name: "alpha", info: { ...info, logoUrl: "https://example.com/second.svg" } })
  )
  expect(view.container.querySelector("img")).toHaveAttribute("src", "https://example.com/second.svg")
})
