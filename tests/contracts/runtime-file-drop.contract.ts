import assert from "node:assert/strict"
import { basename, resolve } from "node:path"

import { test } from "vitest"

import { ipc, ui, waitFor } from "./lib/app"

// A DOM File cannot exercise the native path callback. Drop the specified file from the OS.
const file = process.env.ALWITH_TEST_DROP_FILE
test.skipIf(!file)(
  "a native file drop reaches the main window with its path and physical position",
  async () => {
    assert.ok(file)
    assert.equal(await ui("location.pathname"), "/native-shell-test.html")
    const visible = await ipc("plugin:window|is_visible", { label: "main" })
    try {
      await ui(`(() => {
      const target = document.createElement("div")
      target.id = "file-drop"
      target.textContent = ${JSON.stringify(`Drop ${basename(file)} here`)}
      target.style.cssText = "padding:60px;text-align:center;border:2px dashed currentColor"
      target.ondragover = target.ondrop = event => event.preventDefault()
      document.body.append(target)
      const script = document.createElement("script")
      script.textContent = \`(async () => {
        const api = window.__TAURI_INTERNALS__
        const target = document.getElementById("file-drop")
        const handler = api.transformCallback(({payload}) => {
          target.dataset.result = JSON.stringify(payload)
        })
        const event = "tauri://drag-drop"
        const eventId = await api.invoke("plugin:event|listen", { event, target: { kind: "Window", label: "main" }, handler })
        target.addEventListener("dispose", () => api.invoke("plugin:event|unlisten", { event, eventId }))
        target.dataset.ready = "true"
      })()\`
      document.head.append(script)
      script.remove()
    })()`)
      await waitFor(() => ui("document.querySelector('#file-drop').dataset.ready"), "Drop listener unavailable")
      await ipc("show_main_window")
      const result = await waitFor<string>(
        () => ui("document.querySelector('#file-drop').dataset.result"),
        "No native file drop received",
        300000
      )
      const { paths, position } = JSON.parse(result) as { paths: string[]; position: { x: number; y: number } }
      assert.deepEqual(paths, [resolve(file)])
      assert.equal(
        await ui(`document.elementFromPoint(${position.x}/devicePixelRatio, ${position.y}/devicePixelRatio)?.id`),
        "file-drop"
      )
    } finally {
      await ui(`document.querySelector('#file-drop')?.dispatchEvent(new Event('dispose'))`)
      await ui(`document.querySelector('#file-drop')?.remove()`)
      if (!visible) await ipc("plugin:window|hide", { label: "main" })
    }
  },
  320000
)
