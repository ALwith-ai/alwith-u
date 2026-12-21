import { afterEach, expect, test } from "bun:test"

import { deferEditorResize } from "../editor-resize"

afterEach(() => document.body.replaceChildren())

function setup(className: string) {
  const container = document.createElement("div")
  container.style.width = "100%"
  Object.defineProperty(container, "clientWidth", { value: 432 })
  const divider = document.createElement("div")
  divider.className = className
  document.body.append(container, divider)
  const dispose = deferEditorResize(container)
  const pointer = (type: string, pointerId = 1, button = 0, target = divider) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, button }))
  return { container, dispose, pointer }
}

test.each(["pointerup", "pointercancel", "lostpointercapture"])("restore automatic sizing on %s", (event) => {
  const { container, pointer, dispose } = setup("desktop-shell-divider")
  try {
    pointer("pointerdown", 1, 2)
    pointer("pointerdown", 1, 0, container)
    expect(container.style.width).toBe("100%")
    pointer("pointerdown")
    pointer("pointermove")
    pointer("pointerup", 2)
    expect(container.style.width).toBe("432px")
    pointer(event)
    expect(container.style.width).toBe("100%")
  } finally {
    dispose()
  }
})

test("detached split drags release the editor on blur and unmount", () => {
  const { container, pointer, dispose } = setup("file-workspace-resize")
  pointer("pointerdown")
  expect(container.style.width).toBe("432px")
  window.dispatchEvent(new Event("blur"))
  expect(container.style.width).toBe("100%")
  pointer("pointerdown")
  dispose()
  pointer("pointerdown")
  expect(container.style.width).toBe("100%")
})
