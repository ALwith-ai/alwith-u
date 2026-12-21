import { afterEach, expect, test, vi } from "bun:test"

import { createSession } from "@alwith/module-chat/client"
import { drafts } from "@alwith/module-chat/conversation"
import type { DeviceCapture } from "@alwith/module-device/preview"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

import { Composer } from "@/features/chat/__tests__/timeline-host"
import { initI18n } from "@/lib/i18n"

import { addDeviceCapture } from "../window-routing"

await initI18n("en")

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII="

afterEach(() => {
  drafts.clear()
  vi.unstubAllGlobals()
})

test.each([
  ["image", "Screen.png", { type: "image", mimeType: "image/png", data: png }],
  [
    "video",
    "Recording #1.webm",
    {
      type: "resource_link",
      uri: "file:///tmp/Recording%20%231.webm",
      name: "Recording #1.webm"
    }
  ]
] as const)("adds the %s to the owning composer without inserting its path", async (kind, name, block) => {
  const capture: DeviceCapture = {
    id: "capture",
    sessionId: "owner",
    udid: "simulator",
    kind,
    name,
    path: `/tmp/${name}`,
    createdAt: 0,
    bytes: 3
  }
  const send = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ close: vi.fn() }))
  render(<Composer session={{ ...createSession("owner", "/tmp"), attached: true }} onSubmit={send} />)
  const input = screen.getByRole("textbox")
  fireEvent.change(input, { target: { value: "Check this" } })
  act(() => addDeviceCapture("owner", capture, `data:image/png;base64,${png}`))
  expect(input).toHaveValue("Check this")
  if (kind === "image") expect(screen.getByAltText(name)).toBeInTheDocument()
  else expect(screen.getByText(name)).toBeInTheDocument()
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Send" }))
  await waitFor(() => expect(send).toHaveBeenCalledWith([{ type: "text", text: "Check this" }, block]))
})
