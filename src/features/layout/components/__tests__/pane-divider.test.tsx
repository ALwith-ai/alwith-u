import { afterEach, expect, test, vi } from "bun:test"

import { DesktopWorkspace, useDesktopCanvas } from "@alwith/module-desktop-shell/react"
import { act, cleanup, fireEvent, render } from "@testing-library/react"

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function SplitControl({ id }: { id: string }) {
  const restore = useDesktopCanvas()?.restoreSplit?.get(id)
  return restore ? <button onClick={restore}>Restore</button> : null
}

test.each(["preview", "browser"])("dragging %s onto its own page allows restoring the split", async (id) => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200)
  const view = render(
    <DesktopWorkspace
      navigation={null}
      initialNavigationPinned
      panes={[
        { id: "chat", title: "Chat", children: null, min: 420 },
        { id, title: id, children: <SplitControl id={id} />, min: 420, resizable: true }
      ]}
    />
  )
  await act(async () => {})
  const divider = view.container.querySelector<HTMLElement>(".desktop-shell-divider")!
  const panel = view.container.querySelector<HTMLElement>(`[data-screen-panel="${id}"]`)!
  const initial = panel.style.width
  Object.defineProperty(divider, "setPointerCapture", { value: vi.fn() })
  expect(view.queryByText("Restore")).toBeNull()
  fireEvent.pointerDown(divider, { button: 0, clientX: 500, pointerId: 1 })
  // The pane stops at its minimum while the pointer goes on; only a long pull parts the two panes.
  fireEvent.pointerMove(divider, { clientX: 650, pointerId: 1 })
  // Moves are applied once per frame.
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  expect(panel.style.width).toBe("420px")
  expect(view.getByText("Drag further to move to the next screen")).toBeTruthy()
  fireEvent.pointerMove(divider, { clientX: 700, pointerId: 1 })
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  expect(view.getByText("Release to move to the next screen")).toBeTruthy()
  fireEvent.pointerUp(divider, { pointerId: 1 })
  expect(panel.style.width).toBe("1200px")
  expect(view.queryByText("Release to move to the next screen")).toBeNull()
  fireEvent.click(view.getByText("Restore"))
  expect(panel.style.width).toBe(initial)
  expect(view.queryByText("Restore")).toBeNull()
})

test("pane dragging coalesces movement and flushes the final position on release", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200)
  const view = render(
    <DesktopWorkspace
      navigation={null}
      initialNavigationPinned
      panes={[
        { id: "chat", title: "Chat", children: null, min: 420 },
        { id: "preview", title: "Preview", children: null, min: 320, resizable: true }
      ]}
    />
  )
  await act(async () => {})
  const divider = view.container.querySelector<HTMLElement>(".desktop-shell-divider")!
  const preview = view.container.querySelector<HTMLElement>('[data-screen-panel="preview"]')!
  const frames = new Map<number, FrameRequestCallback>()
  let sequence = 0
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.set(++sequence, callback)
    return sequence
  })
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id)
  })
  Object.defineProperty(divider, "setPointerCapture", { value: vi.fn() })
  const initial = preview.style.width
  document.body.style.userSelect = "text"
  fireEvent.pointerDown(divider, { button: 0, clientX: 500, pointerId: 1 })
  for (const clientX of [510, 520, 530]) fireEvent.pointerMove(divider, { clientX, pointerId: 1 })
  expect(preview.style.width).toBe(initial)
  expect(frames.size).toBe(1)
  act(() => {
    for (const callback of [...frames.values()]) callback(16)
  })
  expect(preview.style.width).not.toBe(initial)
  const intermediate = preview.style.width
  fireEvent.pointerMove(divider, { clientX: 560, pointerId: 1 })
  const pendingDragFrame = sequence
  fireEvent.pointerUp(divider, { pointerId: 1 })
  expect(preview.style.width).not.toBe(intermediate)
  expect(frames.has(pendingDragFrame)).toBe(false)
  expect(document.body.style.userSelect).toBe("text")
  fireEvent.pointerDown(divider, { button: 0, clientX: 500, pointerId: 2 })
  fireEvent.pointerMove(divider, { clientX: -1000, pointerId: 2 })
  fireEvent.pointerUp(divider, { pointerId: 2 })
  const chat = view.container.querySelector<HTMLElement>('[data-screen-panel="chat"]')!
  expect(Number.parseFloat(chat.style.width)).toBeGreaterThanOrEqual(420)
  expect(Number.parseFloat(preview.style.width)).toBeGreaterThanOrEqual(320)
  expect(Number.parseFloat(chat.style.width) + Number.parseFloat(preview.style.width)).toBeLessThanOrEqual(952)
  fireEvent.pointerDown(divider, { button: 0, clientX: 500, pointerId: 3 })
  fireEvent.pointerMove(divider, { clientX: 1500, pointerId: 3 })
  fireEvent.pointerUp(divider, { pointerId: 3 })
  expect(Number.parseFloat(chat.style.width)).toBe(952)
  expect(Number.parseFloat(preview.style.width)).toBe(1200)
  document.body.style.userSelect = ""
})
