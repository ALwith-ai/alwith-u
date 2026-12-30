import { expect, test, vi } from "bun:test"

import { type AttachmentInfo, type DeviceBridge, type DeviceCapture, DevicePanel } from "@alwith/module-device/preview"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

test("yields native composition to capture deletion and closes the dialog after a successful retry", async () => {
  const capture: DeviceCapture = {
    id: "capture",
    sessionId: "session",
    udid: "device",
    path: "/tmp/capture.png",
    name: "capture.png",
    kind: "image",
    createdAt: 0,
    bytes: 1024
  }
  const attachment: AttachmentInfo = {
    udid: capture.udid,
    platform: "ios",
    deviceName: "iPhone 17",
    systemVersion: "26.5",
    owner: { type: "development_session", id: capture.sessionId },
    attachedAt: "2026-01-01T00:00:00Z",
    pixelWidth: 1206,
    pixelHeight: 2622,
    app: null
  }
  const firstDelete = Promise.withResolvers<void>()
  const retryDelete = Promise.withResolvers<void>()
  const removeCapture = vi.fn().mockReturnValueOnce(firstDelete.promise).mockReturnValueOnce(retryDelete.promise)
  const listCaptures = vi.fn().mockResolvedValueOnce([capture]).mockResolvedValue([])
  const update = vi.fn<NonNullable<DeviceBridge["nativeView"]>["update"]>().mockResolvedValue(undefined)
  const mount = vi.fn<NonNullable<DeviceBridge["nativeView"]>["mount"]>().mockResolvedValue("surface")
  const bridge: DeviceBridge = {
    listDevices: () => Promise.resolve([]),
    attach: () => Promise.resolve(attachment),
    detach: () => Promise.resolve(),
    captureFrame: () => Promise.resolve(null),
    gesture: () => Promise.resolve(),
    subscribe(listener) {
      listener([attachment])
      return () => {}
    },
    listCaptures,
    openCapture: () => Promise.resolve(),
    captureUrl: () => Promise.resolve("data:image/png;base64,"),
    removeCapture,
    nativeView: {
      supported: () => Promise.resolve(true),
      mount,
      update,
      unmount: () => Promise.resolve(),
      status: () => Promise.resolve({ frames: 0, error: null })
    }
  }
  const bounds = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 320, 520))
  const style = document.createElement("style")
  style.textContent = "* { opacity: 1; }"
  document.head.append(style)
  const panel = render(<DevicePanel bridge={bridge} language="en" onMaximize={vi.fn()} onClose={vi.fn()} />)
  try {
    await waitFor(() => expect(mount).toHaveBeenCalledWith("device", expect.objectContaining({ visible: true })))
    for (const name of ["Expand", "Close"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("title", name)
    }
    const captures = screen.getByRole("button", { name: "Captures" })
    expect(captures).toHaveAttribute("data-base-ui-tooltip-trigger")
    fireEvent.click(captures)
    fireEvent.click(await screen.findByRole("button", { name: "capture.png" }))
    for (const name of ["Preview in separate window", "Refresh captures", "Close captures"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("title", name)
    }
    const remove = screen.getByRole("button", { name: "Delete capture" })
    expect(remove.closest("[data-base-ui-tooltip-trigger]")).not.toBeNull()
    fireEvent.click(remove)

    const dialog = screen.getByRole("alertdialog", { name: "Delete capture file?" })
    await waitFor(() => expect(update).toHaveBeenLastCalledWith("surface", expect.objectContaining({ visible: false })))
    const confirm = within(dialog).getByRole("button", { name: "Delete file" })
    fireEvent.click(confirm)
    expect(confirm).toBeDisabled()
    expect(dialog).toHaveTextContent("capture.png")
    expect(removeCapture).toHaveBeenCalledExactlyOnceWith("capture")

    firstDelete.reject(new Error("File is busy"))
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("File is busy")
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    retryDelete.resolve()

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole("button", { name: "capture.png" })).not.toBeInTheDocument())
    await waitFor(() => expect(update).toHaveBeenLastCalledWith("surface", expect.objectContaining({ visible: true })))
    expect(removeCapture).toHaveBeenCalledTimes(2)
  } finally {
    panel.unmount()
    style.remove()
    bounds.mockRestore()
  }
})
