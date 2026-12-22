import { afterEach, expect, test, vi } from "bun:test"

import { type AttachmentInfo, type DeviceBridge, DevicePanel } from "@alwith/module-device/preview"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

import { DeviceWorkspaceFrame } from "../device-workspace-frame"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function renderPointing(rotation = 0) {
  const attachment: AttachmentInfo = {
    udid: "device",
    platform: "ios",
    deviceName: "iPhone 17",
    systemVersion: "26.5",
    owner: { type: "development_session", id: "session" },
    attachedAt: "",
    pixelWidth: 1206,
    pixelHeight: 2622,
    pointWidth: 402,
    pointHeight: 874,
    rotation: 0,
    deviceRotation: rotation,
    app: null
  }
  const gesture = vi.fn<DeviceBridge["gesture"]>().mockResolvedValue(undefined)
  const inspect = vi.fn<NonNullable<DeviceBridge["inspect"]>>().mockResolvedValue(
    JSON.stringify({
      elements: [{ type: "Button", label: "Send", frame: { x: 0, y: 0, width: 402, height: 100 }, children: [] }]
    })
  )
  const onRemark = vi.fn().mockResolvedValue(undefined)
  const captureFrame = vi.fn<DeviceBridge["captureFrame"]>().mockResolvedValue("data:image/png;base64,cG5n")
  const bridge: DeviceBridge = {
    listDevices: () => Promise.resolve([]),
    attach: () => Promise.resolve(attachment),
    detach: () => Promise.resolve(),
    captureFrame,
    gesture,
    subscribe(listener) {
      listener([attachment])
      return () => {}
    },
    inspect
  }
  const view = render(<DevicePanel bridge={bridge} onRemark={onRemark} language="en" pollFps={0} />, {
    wrapper: DeviceWorkspaceFrame
  })
  const activate = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Point at something" }))
    await waitFor(() => expect(inspect).toHaveBeenCalledWith("device"))
    const surface = screen.getByRole("application", { name: "Point at something" })
    vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(
      rotation === 90 ? new DOMRect(0, 0, 874, 402) : new DOMRect(0, 0, 402, 874)
    )
    surface.setPointerCapture = vi.fn()
    return surface
  }
  return { ...view, activate, gesture, onRemark, captureFrame }
}

test("pointer focus keeps the device editable and clears its ring suppression on blur", async () => {
  const { container } = renderPointing()
  const surface = container.querySelector<HTMLElement>("[data-device-touch-surface]")!
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 402, 874))
  surface.setPointerCapture = vi.fn()
  for (const focused of [false, true]) {
    if (focused) surface.focus()
    expect(surface).not.toHaveAttribute("data-pointer-focus")
    const input = { pointerId: 1, button: 0, clientX: 20, clientY: 20 }
    await act(() => {
      fireEvent.pointerDown(surface, input)
      fireEvent.pointerUp(surface, input)
      return Promise.resolve()
    })
    expect(surface).toHaveFocus()
    expect(surface).toHaveAttribute("data-pointer-focus")
    surface.blur()
    expect(surface).not.toHaveAttribute("data-pointer-focus")
  }
})

test("Escape clears the selected element before exiting pointing", async () => {
  const { activate, container, gesture, onRemark } = renderPointing()
  const toggle = screen.getByRole("button", { name: "Point at something" })
  expect(toggle).toHaveAttribute("data-point-button")
  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute("aria-pressed", "true")
  fireEvent.keyDown(toggle, { key: "Escape" })
  expect(toggle).toHaveAttribute("aria-pressed", "false")

  const surface = await activate()
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 20, clientY: 20 })
  expect(container.querySelector("[data-device-pointed]")).toBeInTheDocument()
  fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 20, clientY: 20 })
  fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: 20, clientY: 20 })
  const remark = await screen.findByRole("textbox", { name: "Say what you want here" })
  fireEvent.change(remark, { target: { value: "A draft remark" } })
  fireEvent.keyDown(remark, { key: "Escape" })
  expect(remark).not.toBeInTheDocument()
  expect(container.querySelector("[data-device-pointed]")).not.toBeInTheDocument()
  expect(toggle).toHaveAttribute("aria-pressed", "true")
  expect(surface).toHaveFocus()
  fireEvent.keyDown(surface, { key: "Escape", repeat: true })
  expect(toggle).toHaveAttribute("aria-pressed", "true")
  fireEvent.keyDown(surface, { key: "Escape" })
  expect(toggle).toHaveAttribute("aria-pressed", "false")
  expect(toggle).toHaveFocus()
  expect(onRemark).not.toHaveBeenCalled()
  expect(gesture).not.toHaveBeenCalled()
})

test("sending a cropped region keeps pointing available for the next remark", async () => {
  const { activate, onRemark, gesture, captureFrame } = renderPointing(90)
  const completion = Promise.withResolvers<void>()
  onRemark.mockReturnValue(completion.promise)
  const drawImage = vi.fn()
  const rotate = vi.fn()
  const encode = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,Y3JvcA==")
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    rotate,
    translate: vi.fn()
  } as unknown as CanvasRenderingContext2D)
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1206
      naturalHeight = 2622
      decode() {
        return Promise.resolve()
      }
    }
  )
  const surface = await activate()
  fireEvent.pointerDown(surface, { pointerId: 2, button: 0, clientX: 437, clientY: 0 })
  fireEvent.pointerMove(surface, { pointerId: 2, clientX: 874, clientY: 201 })
  fireEvent.pointerUp(surface, { pointerId: 2, button: 0, clientX: 874, clientY: 201 })

  const remark = await screen.findByRole("textbox")
  expect(remark.closest("[data-device-rounded-overlay]")).toBeInTheDocument()
  fireEvent.change(remark, { target: { value: "Adjust this area" } })
  const send = screen.getByRole("button", { name: "Send" })
  fireEvent.submit(remark.closest("form")!)
  await waitFor(() => expect(onRemark).toHaveBeenCalledTimes(1))
  expect(captureFrame).toHaveBeenCalledTimes(1)
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 603, 1311, -301.5, -655.5, 603, 1311)
  expect(rotate).toHaveBeenCalledWith(Math.PI / 2)
  expect(encode).toHaveBeenCalledWith("image/png")
  expect(send).toBeDisabled()
  expect(send).toHaveAttribute("aria-busy", "true")
  expect(onRemark).toHaveBeenCalledWith({
    text: "Adjust this area",
    context: expect.stringContaining("width 201, height 437, in logical points") as string,
    screenshot: "Y3JvcA=="
  })
  expect(gesture).not.toHaveBeenCalled()
  completion.resolve()
  await waitFor(() => expect(remark).not.toBeInTheDocument())
  expect(screen.getByRole("button", { name: "Point at something" })).toHaveAttribute("aria-pressed", "true")
  expect(surface).toHaveFocus()
  fireEvent.pointerDown(surface, { pointerId: 3, button: 0, clientX: 437, clientY: 201 })
  fireEvent.pointerMove(surface, { pointerId: 3, clientX: 650, clientY: 320 })
  fireEvent.pointerUp(surface, { pointerId: 3, button: 0, clientX: 650, clientY: 320 })
  const next = await screen.findByRole("textbox")
  expect(next).toHaveValue("")
  fireEvent.keyDown(next, { key: "Escape" })
  expect(next).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Point at something" })).toHaveAttribute("aria-pressed", "true")
})
