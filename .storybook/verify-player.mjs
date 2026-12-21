import assert from "node:assert/strict"

import { chromium } from "playwright"

// Verify the connected presentation against the same source checkpoints used in the catalog.
const base = process.env.STORYBOOK_URL ?? "http://127.0.0.1:6007"
const index = await (await fetch(`${base}/index.json`)).json()
const entries = Object.values(index.entries)
const flows = entries.filter((entry) => entry.type === "story" && entry.title.startsWith("流程/"))
assert(flows.length > 0)
assert(
  flows.every((entry) => entry.name === "完整流程图"),
  "Standalone workflow pages remain in the sidebar"
)
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  const open = async (story, query = "") => {
    console.log("Checking", story)
    await page.goto(`${base}/iframe.html?id=${story}&viewMode=story${query}`)
    await page.locator("[data-workflow-diagram]").waitFor({ timeout: 60_000 })
    await page.waitForFunction(
      () => {
        const steps = [...document.querySelectorAll("[data-workflow-step]")]
        return steps.length && steps.every((step) => step.getAttribute("data-ready") === "true")
      },
      null,
      { timeout: 60_000 }
    )
  }
  await open("workflow-account-register--sequence")
  const cards = page.locator("[data-workflow-step]")
  const bar = page.getByRole("toolbar", { name: "流程播放控制" })
  const progress = bar.getByRole("slider")
  const view = () => page.locator("[data-workflow-diagram]").getAttribute("data-view")
  const active = () => page.locator('[data-current="true"] [data-workflow-step]').getAttribute("data-workflow-step")
  assert.equal(await view(), "overview")
  assert.equal(await cards.count(), 6)
  assert.equal(await page.locator(".wf-player h1").innerText(), "账户注册")
  assert((await cards.first().boundingBox()).width <= 250)
  await page.getByRole("button", { name: /环节 1 · 进入注册页/ }).click()
  assert.equal(await view(), "player")
  assert.equal(await active(), "1")
  assert.equal(await progress.inputValue(), "0")
  const visible = () => page.locator('[data-visible="true"] [data-workflow-step]').getAttribute("data-workflow-step")
  const verifyTarget = async () => {
    assert.equal(await visible(), "0")
    const marker = page.locator(".wf-cue")
    assert.equal(await marker.innerHTML(), "")
    assert.match(await page.locator(".wf-heading").innerText(), /进入注册页/)
    assert.match(await page.locator(".wf-note").innerText(), /选择「注册」标签/)
    assert.equal(
      await marker.evaluate((node) => {
        const style = getComputedStyle(node)
        return (
          style.outlineStyle === "solid" &&
          style.outlineColor === "rgb(79, 93, 255)" &&
          Number.parseFloat(style.outlineWidth) === 2 &&
          Number.parseFloat(style.outlineOffset) <= 1 &&
          style.boxShadow === "none" &&
          style.animationName === "none"
        )
      }),
      true
    )
    const target = page.frameLocator('[data-visible="true"] iframe').getByRole("tab", { name: "注册" })
    // Frame-local bounds must be projected through the scaled iframe.
    const local = await target.evaluate((node) => node.getBoundingClientRect().toJSON())
    await page.waitForFunction(
      (rect) => {
        const node = document.querySelector(".wf-cue")
        const frame = document.querySelector('[data-visible="true"] iframe')
        if (!node || !frame) return false
        const bounds = frame.getBoundingClientRect()
        const scale = bounds.width / frame.contentWindow.innerWidth
        const actual = node.getBoundingClientRect()
        return (
          Math.abs(actual.x - bounds.x - rect.x * scale) < 2 &&
          Math.abs(actual.y - bounds.y - rect.y * scale) < 2 &&
          Math.abs(actual.width - rect.width * scale) < 2 &&
          Math.abs(actual.height - rect.height * scale) < 2
        )
      },
      local,
      { timeout: 3000 }
    )
  }
  await verifyTarget()
  await page.getByText("查看结果").click()
  assert.equal(await visible(), "1")
  assert.equal(await page.locator(".wf-cue").count(), 0)
  await page.getByText("查看操作").click()
  await verifyTarget()
  await bar.getByLabel("下一环节").click()
  assert.equal(await active(), "2")
  const heading = page.locator(".wf-heading strong")
  assert.equal(await heading.innerText(), "填写注册资料")
  await page.getByLabel("下一步", { exact: true }).click()
  assert.equal(await active(), "3")
  assert.equal(await heading.innerText(), "填写注册资料")
  assert.match(await page.locator(".wf-note").innerText(), /验证码/)
  await page.getByLabel("上一步", { exact: true }).click()
  assert.equal(await active(), "2")
  await bar.getByLabel("下一环节").click()
  assert.equal(await active(), "5")
  await bar.getByLabel("上一环节").click()
  assert.equal(await active(), "2")
  await bar.getByLabel("上一环节").click()
  assert.equal(await active(), "1")
  assert.match(await page.getByText("打开单页 ↗").getAttribute("href"), /workflowStep=1/)
  await page.getByText("放大", { exact: true }).click()
  assert((await cards.first().boundingBox()).width >= 1200)
  await verifyTarget()
  await page.getByText("适应窗口").click()
  await bar.getByText("总览").click()
  await bar.getByRole("combobox").selectOption("3")
  await bar.getByText("▶ 播放完整流程").click()
  await page.waitForFunction(() => document.querySelector('[data-visible="true"] [data-workflow-step="0"] .wf-cue'))
  await page.waitForFunction(() =>
    document.querySelector('[data-current="true"][data-visible="true"] [data-workflow-step="1"]')
  )
  await bar.getByText("Ⅱ 暂停").click()
  const paused = await progress.inputValue()
  await page.waitForTimeout(250)
  assert.equal(await progress.inputValue(), paused)
  await progress.press("End")
  assert.equal(await active(), "5")
  await bar.getByText("↻ 重播").click()
  assert.equal(await active(), "1")
  await bar.getByText("总览").click()
  assert.equal(await view(), "overview")
  assert.equal(await progress.inputValue(), "0")
  assert.equal(await page.locator(".wf-image iframe").count(), 6)
  await page.getByText("全屏观看").click()
  await page.getByText("退出全屏").click()
  await open("workflow-plugins-install--sequence")
  assert.equal(await cards.count(), 3)
  const checkpoints = page.frames().filter((frame) => frame.url().includes("workflowStep="))
  await checkpoints[0].getByRole("button", { name: "Documents", exact: true }).waitFor()
  await checkpoints[1].getByRole("heading", { name: "Documents", exact: true }).waitFor()
  assert.equal(checkpoints.length, 3)
  await page.screenshot({ path: "/tmp/workflow-diagram-plugins.png", fullPage: true })
  await page.setViewportSize({ width: 480, height: 800 })
  await page.waitForFunction(() => innerWidth === 480)
  assert(await page.locator(".wf-stage").evaluate((node) => node.scrollWidth <= node.clientWidth))
  assert((await cards.nth(1).boundingBox()).y > (await cards.first().boundingBox()).y)
  await page.screenshot({ path: "/tmp/workflow-narrow.png" })
  await page.setViewportSize({ width: 1440, height: 1000 })
  for (const [story, chapters] of [
    ["workflow-files-dirtysave--sequence", 3],
    ["workflow-plugin-recovery-install--sequence", 2],
    ["workflow-files-states-crossprojectmove--sequence", 3],
    ["workflow-settings-sections--sequence", 4]
  ]) {
    await open(story)
    const steps = await page.locator("[data-workflow-step]").count()
    assert.equal(await page.locator(".wf-card button").count(), chapters)
    console.log(`${story}: ${steps} source pages and ${chapters} overview buttons passed`)
  }
  await page.screenshot({ path: "/tmp/workflow-diagram-settings.png", fullPage: true })
  await open("workflow-plugins-install--sequence", "&globals=theme:dark;locale:zh-CN")
  for (const frame of page.frames().filter((frame) => frame.url().includes("workflowStep="))) {
    assert(await frame.locator("html").evaluate((element) => element.classList.contains("dark")))
    await frame
      .getByRole("button", { name: /安装|卸载/ })
      .first()
      .waitFor()
  }
  await page.screenshot({ path: "/tmp/workflow-diagram-dark.png", fullPage: true })
  console.log(
    `${flows.length} workflow entries; no standalone pages; source checkpoints, modal/menu isolation, zoom, narrow viewport and theme passed`
  )
} finally {
  await browser.close()
}
