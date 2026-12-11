/** Retained main-window close semantics, identical on CEF and Wry. */
import assert from "node:assert/strict"

import { afterAll, beforeAll, describe, test } from "vitest"

import { ipc, rpc, ui, waitFor } from "./lib/app"

describe("main window close", () => {
  const call = <T>(command: string, value?: unknown): Promise<T> =>
    rpc("ipc", { window: "main", command: `plugin:window|${command}`, args: { label: "main", value } })

  beforeAll(async () => {
    const page = String(await ui("location.pathname"))
    assert.ok(page.includes("native-shell-test.html"), "Use the isolated shell test application")
    await ipc("show_main_window")
  })

  afterAll(async () => {
    await ipc("show_main_window")
  })

  async function closed() {
    await waitFor(async () => !(await call<boolean>("is_visible")), "Closed window must become hidden")
    assert.equal(await call<boolean>("is_fullscreen"), false, "Closing must release the fullscreen Space")
    assert.ok(String(await ui("location.pathname")).includes("native-shell-test.html"), "Background host survives")
  }

  test("closing a normal window retains its host and reopening restores visibility", async () => {
    await call("close")
    await closed()
    await ipc("show_main_window")
    await waitFor(() => call<boolean>("is_visible"), "Main window must reopen")
  })

  test("resize subscribers receive the completed fullscreen state in both directions", async () => {
    await waitFor(
      () => ui("document.documentElement.dataset.fullscreenObserver === 'ready'"),
      "The shell fixture must subscribe to native window events"
    )
    for (const fullscreen of [true, false]) {
      await ui("delete document.documentElement.dataset.fullscreenSnapshot")
      await call("set_fullscreen", fullscreen)
      await waitFor(
        () => ui(`document.documentElement.dataset.fullscreenSnapshot === '${fullscreen}'`),
        `Resize subscribers must observe fullscreen=${fullscreen}`
      )
    }
  })

  test("closing fullscreen releases its Space before hiding, including a repeated close", async () => {
    await call("set_fullscreen", true)
    await waitFor(() => call<boolean>("is_fullscreen"), "Main window must enter fullscreen")
    await call("close")
    await call("close")
    await closed()
    await ipc("show_main_window")
    await waitFor(() => call<boolean>("is_visible"), "Main window must reopen after fullscreen close")
    assert.equal(await call<boolean>("is_fullscreen"), false)
  })

  test("reopening during fullscreen close cancels the deferred hide", async () => {
    await call("set_fullscreen", true)
    await waitFor(() => call<boolean>("is_fullscreen"), "Main window must enter fullscreen")
    await call("close")
    await ipc("show_main_window")
    await waitFor(async () => !(await call<boolean>("is_fullscreen")), "Fullscreen exit must finish")
    // Observe beyond AppKit's exit animation, where an uncancelled deferred hide would run.
    const deadline = Date.now() + 2000
    while (Date.now() < deadline) {
      assert.equal(await call<boolean>("is_visible"), true, "A reopened window must remain visible")
      await Bun.sleep(50)
    }
  })
})
