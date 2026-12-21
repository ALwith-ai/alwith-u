import i18n from "i18next"
import type { ComponentProps } from "react"
import { within } from "storybook/test"

import { BrowserWorkspace } from "../../../src/features/browser/browser-workspace"
import { prepareBrowser } from "../../fixtures/browser"
import preview from "../../preview"
import type { SharedMeta } from "../page-meta"

export const pageMeta = {
  args: { active: true, maximized: false, onMaximize() {}, onClose() {} },
  parameters: { layout: "fullscreen", productPage: true },
  decorators: [
    (Story) => (
      <main className="flex h-dvh flex-col bg-background">
        <Story />
      </main>
    )
  ],
  beforeEach: ({ parameters }) =>
    prepareBrowser((parameters.browserScenario as Parameters<typeof prepareBrowser>[0] | undefined) ?? "empty")
} satisfies SharedMeta<ComponentProps<typeof BrowserWorkspace>>

const meta = preview.meta({
  title: "页面/内置浏览器",
  component: BrowserWorkspace,
  excludeStories: ["pageMeta"],
  ...pageMeta
})

export const Start = meta.story({
  name: "新标签页",
  parameters: { pageStateGroup: "起始页" }
})

export const Library = meta.story({
  name: "书签与常用网站",
  parameters: { pageStateGroup: "起始页", browserScenario: "library" }
})

export const MultipleTabs = meta.story({
  name: "多个标签页",
  parameters: { pageStateGroup: "标签管理" },
  play: async ({ canvas, userEvent }) => {
    const add = await canvas.findByRole("button", {
      name: i18n.t("browser.newTabButton")
    })
    await userEvent.click(add)
    await userEvent.click(add)
  }
})

export const TabMenu = meta.story({
  name: "批量关闭标签页",
  parameters: { pageStateGroup: "标签管理" },
  play: async ({ canvas, userEvent }) => {
    const add = await canvas.findByRole("button", {
      name: i18n.t("browser.newTabButton")
    })
    await userEvent.click(add)
    await userEvent.click(add)
    await userEvent.pointer({
      target: canvas.getAllByRole("tab")[1],
      keys: "[MouseRight]",
      coords: { x: 250, y: 20 }
    })
  }
})

export const Bookmarks = meta.story({
  name: "书签管理",
  parameters: { pageStateGroup: "书签与历史记录", browserScenario: "library" },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: i18n.t("browser.menu") }))
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole("menuitem", { name: i18n.t("browser.library") }))
  }
})

export const Downloads = meta.story({
  name: "下载记录",
  parameters: { pageStateGroup: "下载", browserScenario: "downloads" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", {
        name: i18n.t("browser.downloadsRunning", { count: 0 })
      })
    )
  }
})
