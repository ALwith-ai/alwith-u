import assert from "node:assert/strict"

import { test } from "vitest"

import { ipc, rpc, ui, waitFor } from "./lib/app"

test("the active host stays focused when the browser takes keyboard focus", async () => {
  assert.ok(String(await ui("location.pathname")).endsWith("/native-shell-test.html"), "Use the shell fixture")
  const call = (command: string): Promise<unknown> => ipc(`plugin:window|${command}`, { label: "main" })
  const events = (): Promise<string> => ui("document.documentElement.dataset.focusEvents")
  const expectFocus = async (sequence: string): Promise<void> => {
    await waitFor(async () => (await events()).length >= sequence.length, `Missing focus transition ${sequence}`)
    assert.equal(await call("is_focused"), sequence.endsWith("1"))
    assert.equal(await events(), sequence, "Only activation changes should reach window focus listeners")
  }

  await waitFor(() => ui("document.documentElement.dataset.focusObserver === 'ready'"), "Focus listeners not ready")
  const visible = await call("is_visible")
  try {
    if (visible) {
      await call("hide")
      await waitFor(async () => !(await call("is_focused")), "Hidden host still focused")
    }
    await ui("document.documentElement.dataset.focusEvents = ''")
    await ipc("show_main_window")
    await rpc("click", { window: "main", selector: "h1" })
    await waitFor(() => ui("document.hasFocus()"), "Browser did not receive focus")
    await expectFocus("1")
    await call("minimize")
    await expectFocus("10")
    await ipc("show_main_window")
    await expectFocus("101")
    await call("hide")
    await expectFocus("1010")
  } finally {
    if (visible) await ipc("show_main_window")
    else await call("hide")
  }
})
