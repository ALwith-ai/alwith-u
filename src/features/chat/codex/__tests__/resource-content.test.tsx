import { mock } from "bun:test"

import { addPrompt, createSession, type ToolItem } from "@alwith/module-chat/client"
import { formatMentionUri } from "@alwith/module-chat/conversation"
import { ResourceContent } from "@alwith/module-chat/resource-content"
import * as core from "@tauri-apps/api/core"
import * as opener from "@tauri-apps/plugin-opener"
import { fireEvent, render, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, expect, test, vi } from "vitest"

import { WorkspaceContext } from "@/features/workspace/context"
import { initI18n } from "@/lib/i18n"

import { ChatTimelineHost, renderTimeline, runningSession } from "../../__tests__/timeline-host"
import { ImageLightbox } from "../../dialogs/image-lightbox"
import { ChatDirectoryContext } from "../../file-actions"

const actualApiCore = await vi.importActual<object>("@tauri-apps/api/core")
await mock.module("@tauri-apps/api/core", () => ({ ...actualApiCore }))

const actualPluginOpener = await vi.importActual<object>("@tauri-apps/plugin-opener")
await mock.module("@tauri-apps/plugin-opener", () => ({ ...actualPluginOpener }))

await initI18n("en")
const mocks: Array<{ mockRestore(): void }> = []
afterEach(() => {
  for (const mock of mocks.splice(0)) mock.mockRestore()
})

const blob = {
  type: "resource" as const,
  resource: { uri: "file:///tmp/photo.png", mimeType: "image/png", blob: "aGVsbG8=" }
}

test("generated images use a preview card and an icon download without size controls", () => {
  const view = render(
    <ChatTimelineHost>
      <ResourceContent block={blob} generated />
    </ChatTimelineHost>
  )
  expect(view.getByRole("button", { name: "View image" })).toBeDefined()
  const download = view.getByRole("button", { name: "Download photo.png" })
  expect(download.textContent).toBe("")
  expect(view.queryByText("Download at size")).toBeNull()
  expect(view.queryByRole("spinbutton")).toBeNull()
})

test("file references preserve encoded names, bare line locations and reserved filename characters", async () => {
  const path = vi.spyOn(opener, "openPath").mockResolvedValue()
  mocks.push(path)
  const refs = [
    "README.md:12",
    "100%.pdf",
    "reports/report%20one.pdf",
    "reports/%E6%8A%A5%E5%91%8A.pdf",
    formatMentionUri({ kind: "file", absPath: "/tmp/a#b?c.pdf" })
  ]
  const view = render(
    <ChatDirectoryContext value="/tmp/project%20">
      <ChatTimelineHost>
        {refs.map((uri) => (
          <ResourceContent key={uri} block={{ type: "resource_link", uri, name: uri }} />
        ))}
      </ChatTimelineHost>
    </ChatDirectoryContext>
  )
  for (const uri of refs) fireEvent.click(view.getByRole("button", { name: uri }))
  await waitFor(() =>
    expect(path.mock.calls).toEqual([
      ["/tmp/project%20/README.md"],
      ["/tmp/project%20/100%.pdf"],
      ["/tmp/project%20/reports/report one.pdf"],
      ["/tmp/project%20/reports/报告.pdf"],
      ["/tmp/a#b?c.pdf"]
    ])
  )
})

test("download passes the exact payload to the native save dialog and reports failure", async () => {
  const invoke = vi.spyOn(core, "invoke").mockResolvedValue(false)
  const error = vi.spyOn(toast, "error").mockImplementation(() => "error")
  mocks.push(invoke, error)
  const view = render(
    <ChatTimelineHost>
      <ResourceContent block={blob} />
    </ChatTimelineHost>
  )
  const button = view.getByRole("button", { name: "Download photo.png" })
  fireEvent.click(button)
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "plugin:alwith-chat|save_file",
      { name: "photo.png", data: "aGVsbG8=" },
      undefined
    )
  )
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
  expect(error).not.toHaveBeenCalled()
  invoke.mockRejectedValue(new Error("Disk full"))
  fireEvent.click(button)
  await waitFor(() => expect(error).toHaveBeenCalledWith("Disk full"))
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false))
})

test("Blob images open the lightbox and undecodable images retain the download action", async () => {
  const view = render(
    <ChatTimelineHost>
      <ResourceContent block={blob} />
      <ImageLightbox />
    </ChatTimelineHost>
  )
  fireEvent.click(view.getByRole("button", { name: "View image" }))
  expect(view.getByRole("dialog").querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,aGVsbG8=")
  fireEvent.keyDown(view.getByRole("dialog"), { key: "Escape" })
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull())
  fireEvent.error(view.container.querySelector("img") as HTMLImageElement)
  expect(view.queryByRole("button", { name: "View image" })).toBeNull()
  expect(view.getByRole("button", { name: "Download photo.png" })).toBeDefined()
})

test("user references are clickable and resolve against their own thread directory", async () => {
  const path = vi.spyOn(opener, "openPath").mockResolvedValue()
  const error = vi.spyOn(toast, "error").mockImplementation(() => "error")
  mocks.push(path, error)
  const session = addPrompt(
    createSession("owner", "/tmp/owner"),
    [{ type: "resource_link", uri: "reports/result.pdf", name: "result.pdf" }, blob],
    "prompt"
  )
  const view = renderTimeline(session)
  fireEvent.click(await view.findByRole("button", { name: "result.pdf" }))
  await waitFor(() => expect(path).toHaveBeenCalledWith("/tmp/owner/reports/result.pdf"))
  expect(view.container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,aGVsbG8=")
})

test("tool resources expose Blob previews, file links and downloads", async () => {
  const path = vi.spyOn(opener, "openPath").mockResolvedValue()
  mocks.push(path)
  const item: ToolItem = {
    id: "files",
    at: 1,
    replayed: false,
    _meta: null,
    kind: "tool",
    name: "export",
    title: "Export files",
    toolKind: "other",
    status: "completed",
    locations: [],
    rawInput: {},
    rawOutput: null,
    endedAt: 2,
    content: [
      { type: "content", content: blob },
      { type: "content", content: { type: "resource_link", uri: "file:///tmp/report.pdf", name: "report.pdf" } },
      {
        type: "content",
        content: {
          type: "resource",
          resource: { uri: "file:///tmp/movie.mp4", mimeType: "video/mp4", blob: "aGVsbG8=" }
        }
      }
    ]
  }
  const view = renderTimeline(runningSession("resource-content", "/tmp", [item]))
  // The activity lists the tool's files and the reply repeats them as results.
  expect(await view.findAllByRole("button", { name: "Download photo.png" })).not.toHaveLength(0)
  expect(view.getAllByRole("button", { name: "Download movie.mp4" })).not.toHaveLength(0)
  expect(view.container.querySelector("video")).toBeNull()
  fireEvent.click(view.getAllByRole("button", { name: "report.pdf" })[0])
  await waitFor(() => expect(path).toHaveBeenCalledWith("/tmp/report.pdf"))
})

test("file links deliver the decoded path and line/column to the workspace", async () => {
  const openFile = vi.fn().mockResolvedValue(undefined)
  const view = render(
    <WorkspaceContext value={{ visible: true, toggle: vi.fn(), openFile, openProject: vi.fn(), revealEntry: vi.fn() }}>
      <ChatDirectoryContext value="/tmp/project">
        <ChatTimelineHost>
          <ResourceContent
            block={{ type: "resource_link", uri: "中文%20space%20%231.txt:2:3", name: "Located file" }}
          />
        </ChatTimelineHost>
      </ChatDirectoryContext>
    </WorkspaceContext>
  )
  fireEvent.click(view.getByRole("button", { name: "Located file" }))
  await waitFor(() =>
    expect(openFile).toHaveBeenCalledWith("/tmp/project/中文 space #1.txt", "/tmp/project", {
      lineNumber: 2,
      column: 3
    })
  )
  view.unmount()
})

test("replayed user images render thumbnails above the body without attachment paths", async () => {
  const session = addPrompt(
    createSession("images", "/tmp/project"),
    [
      { type: "text", text: "检测图片" },
      { type: "image", mimeType: "image/png", data: "aGVsbG8=" },
      {
        type: "resource_link",
        name: "Image unavailable",
        uri: "codex-image:unavailable",
        _meta: { codex: { imageUnavailable: true } }
      }
    ],
    "image-prompt"
  )
  const view = renderTimeline(session, <ImageLightbox />)
  expect(await view.findByText("检测图片")).toBeDefined()
  expect(view.getByText("Image unavailable")).toBeDefined()
  expect(view.container.querySelector(".codex-user-images img")?.getAttribute("src")).toBe(
    "data:image/png;base64,aGVsbG8="
  )
  expect(view.queryByText(/Files mentioned|file:\/\/|codex-image:/)).toBeNull()
  expect(view.queryByRole("button", { name: "Image unavailable" })).toBeNull()
  fireEvent.click(view.getByRole("button", { name: "" }))
  expect(view.getByRole("dialog").querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,aGVsbG8=")
})

test("a just-sent local image keeps its thumbnail and opens the original file", async () => {
  const response = Promise.withResolvers<{ kind: "image"; mimeType: string; data: string }>()
  const invoke = vi.spyOn(core, "invoke").mockReturnValue(response.promise)
  mocks.push(invoke)
  const session = addPrompt(
    createSession("local-image", "/tmp/project"),
    [
      {
        type: "image",
        uri: "file:///tmp/%E5%8E%9F%E5%9B%BE%20%231.png",
        mimeType: "image/png",
        data: "AA==",
        _meta: { "alwith.localImage": true }
      }
    ],
    "just-sent"
  )
  const view = renderTimeline(session, <ImageLightbox />)
  const chip = view.container.querySelector<HTMLButtonElement>(".codex-user-image[data-local-image]")!
  expect(chip.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,AA==")
  expect(invoke).not.toHaveBeenCalledWith("plugin:alwith-chat|preview_file", expect.anything(), undefined)

  fireEvent.click(chip)
  const dialog = view.getByRole("dialog")
  expect(dialog.querySelector("img")).toBeNull()
  expect(view.getByRole("status", { name: "Loading original image…" })).toBeInTheDocument()
  expect(invoke).toHaveBeenCalledWith("plugin:alwith-chat|preview_file", { path: "/tmp/原图 #1.png" }, undefined)

  response.resolve({ kind: "image", mimeType: "image/png", data: "aGVsbG8=" })
  await waitFor(() => expect(dialog.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,aGVsbG8="))
  expect(chip.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,AA==")
  fireEvent.click(view.getByRole("button", { name: "Close" }))
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull())
})

test("outside resource links keep their position when opened by the main chat", async () => {
  const openFile = vi.fn().mockResolvedValue(undefined)
  const systemOpen = vi.spyOn(opener, "openPath").mockResolvedValue()
  mocks.push(systemOpen)
  const view = render(
    <WorkspaceContext value={{ visible: true, toggle: vi.fn(), openFile, openProject: vi.fn(), revealEntry: vi.fn() }}>
      <ChatDirectoryContext value="/tmp/project">
        <ChatTimelineHost>
          <ResourceContent
            block={{
              type: "resource_link",
              uri: "file:///tmp/outside/%E4%B8%AD%E6%96%87%20%231.txt#L2C3",
              name: "External file"
            }}
          />
        </ChatTimelineHost>
      </ChatDirectoryContext>
    </WorkspaceContext>
  )
  fireEvent.click(view.getByRole("button", { name: "External file" }))
  await waitFor(() =>
    expect(openFile).toHaveBeenCalledWith("/tmp/outside/中文 #1.txt", "/tmp/project", { lineNumber: 2, column: 3 })
  )
  expect(systemOpen).not.toHaveBeenCalled()
})
