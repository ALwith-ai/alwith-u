import { expect, test } from "vitest"

import { conversations, ipc, requireBrowserFixture, ui } from "./lib/app"

test("a busy guest follows the final window size without another resize", async () => {
  await requireBrowserFixture()
  await ipc("show_main_window")
  const original = await ipc("plugin:window|inner_size", { label: "main" })
  const resize = (value: unknown) => ipc("plugin:window|set_size", { label: "main", value })
  const talks = conversations("resize-contract")
  let busyWidth = 0
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/busy") {
        busyWidth = Number(url.searchParams.get("width"))
        return new Response(null, { status: 204 })
      }
      return new Response(
        `<!doctype html><main style="position:fixed;inset:0"></main><script>
        const layout = () => document.querySelector('main').dataset.size = [innerWidth, innerHeight].join(',')
        addEventListener('resize', layout)
        layout()
      </script>`,
        { headers: { "Content-Type": "text/html" } }
      )
    }
  })
  try {
    const agent = await talks.agent()
    const { target } = await agent<{ target: string }>("browser_open", { url: server.url.href })
    await agent("browser_wait", { target, selector: "main[data-size]" })
    const evaluate = async <T = unknown>(expression: string) =>
      (await agent<{ result: T }>("browser_evaluate", { target, expression })).result
    const bounds = () =>
      ui(`(() => {
        const surface = document.querySelector('[role=tabpanel]:not([inert]) embed')
        return [surface.clientWidth, surface.clientHeight].join(',')
      })()`)
    const sizes = () =>
      evaluate(`(() => {
        const content = document.querySelector('main')
        return [[innerWidth,innerHeight].join(','), content.dataset.size, [content.offsetWidth,content.offsetHeight].join(',')]
      })()`)
    await resize({ Logical: { width: 1100, height: 740 } })
    await expect.poll(bounds, { timeout: 10000 }).toMatch(/^1100,/)
    const initial = await bounds()
    await expect.poll(sizes, { timeout: 10000 }).toEqual([initial, initial, initial])
    for (const direction of [1, -1]) {
      await evaluate(`addEventListener('resize', () => {
        window.blockedAt = Date.now()
        fetch('/busy?width=' + innerWidth)
        const end = performance.now() + 800
        while (performance.now() < end) {}
        window.unblockedAt = Date.now()
      }, {once:true}); true`)
      for (const step of [1, 3, 2, 4]) {
        const delta = direction * step
        await resize({ Logical: { width: 1200 + delta * 50, height: 800 + delta * 30 } })
        if (step === 1) await expect.poll(() => busyWidth, { timeout: 10000 }).toBe(1200 + delta * 50)
      }
      await expect.poll(bounds, { timeout: 10000 }).toContain(`${1200 + direction * 200},`)
      const expected = await bounds()
      const resizedAt = Date.now()
      await expect.poll(sizes, { timeout: 10000 }).toEqual([expected, expected, expected])
      const [start, end] = await evaluate<[number, number]>("[window.blockedAt, window.unblockedAt]")
      console.info({ expected, busyMs: end - start, remainingBusyMsAtResize: end - resizedAt })
    }
    await agent("browser_close", { target })
  } finally {
    await resize({ Physical: original })
    await talks.close()
    await server.stop(true)
  }
})
