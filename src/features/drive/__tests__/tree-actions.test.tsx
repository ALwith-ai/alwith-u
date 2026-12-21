import { afterEach, expect, test, vi } from "bun:test"

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const boundary = vi.hoisted(() => ({ request: vi.fn(), writeText: vi.fn(), error: vi.fn(), language: "en" }))
await vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: boundary.writeText }))
await vi.mock("../controller", () => ({ drive: { request: boundary.request } }))
await vi.mock("@alwith/module-drive/react", () => ({
  useDriveSelector: (_controller: unknown, select: (state: unknown) => unknown) =>
    select({
      snapshot: {
        running: true,
        baseUrl: "https://drive.test",
        webBaseUrl: "https://web.test",
        localRoot: "/drive",
        roots: []
      }
    }),
  isPinned: () => false,
  togglePinned: vi.fn()
}))
await vi.mock("@alwith/module-drive/content", () => ({
  resolveDriveRoot: () => ({ root: { canWrite: true } }),
  resolveCondenseScope: () => ({ scopePath: "file.txt" }),
  driveFileDeepLink: () => "alwith://file/42",
  driveFileWebUrl: () => "https://web.test/file/42"
}))
await vi.mock("../pinned", () => ({ useDrivePins: () => [], saveDrivePins: vi.fn() }))
await vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: boundary.language } }) }))
await vi.mock("sonner", () => ({ toast: { error: boundary.error, success: vi.fn() } }))
await vi.mock("@/components/ui/context-menu", () => ({
  ContextMenuItem: ({ children, onClick }: { children: React.ReactNode; onClick: () => void }) => (
    <button onClick={onClick}>{children}</button>
  )
}))
import { DriveTreeActions } from "../tree-actions"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  boundary.language = "en"
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function renderFile(path = "/drive/file.txt") {
  return render(
    <DriveTreeActions
      path={path}
      isDirectory={false}
      onSharing={vi.fn()}
      onCondense={vi.fn()}
      onMove={vi.fn()}
      onPublish={vi.fn()}
      saveDocument={vi.fn()}
    />
  )
}

test.each([
  ["Copy web link", "https://web.test/file/42"],
  ["Copy desktop link", "alwith://file/42"]
])("%s waits for an uploading placeholder to receive its cloud id", async (label, url) => {
  vi.useFakeTimers()
  let reads = 0
  boundary.request.mockImplementation(({ type }) => {
    if (type === "fileRemoteId") return Promise.resolve({ type: "id", data: ++reads === 1 ? null : "42" })
    if (type === "file")
      return Promise.resolve({ type: "file", data: { projectId: 1, path: "file.txt", state: "uploading" } })
    return Promise.resolve({ type: "done" })
  })
  boundary.writeText.mockResolvedValue(undefined)
  renderFile("/drive/file.txt.yupcloud")
  await act(async () => {
    fireEvent.click(screen.getByText(label))
    await vi.advanceTimersByTimeAsync(0)
  })
  expect(boundary.request).toHaveBeenCalledWith({ type: "fileRemoteId", path: "/drive/file.txt" })
  expect(boundary.request).toHaveBeenCalledWith({ type: "syncProject", projectId: 1 })
  expect(boundary.writeText).not.toHaveBeenCalled()
  expect(boundary.error).not.toHaveBeenCalled()
  await act(async () => vi.advanceTimersByTimeAsync(500))
  expect(boundary.writeText).toHaveBeenCalledWith(url)
  expect(boundary.error).not.toHaveBeenCalled()
})

test.each([
  ["ignored", "Error: This kind of file is not synchronized to the cloud, so it has no link"],
  ["skippedTooLarge", "Error: This file exceeds the upload limit and was not uploaded"],
  ["error", "Error: This file failed to upload: Locked by another application"],
  ["forbidden", "Error: This file failed to upload: Locked by another application"]
])("copying a %s file reports the shared failure reason", async (state, message) => {
  boundary.request.mockImplementation(({ type }) => {
    if (type === "fileRemoteId") return Promise.resolve({ type: "id", data: null })
    if (type === "file") return Promise.resolve({ type: "file", data: { projectId: 1, path: "file.txt", state } })
    if (type === "failedUploads")
      return Promise.resolve({
        type: "failedUploads",
        data: [{ path: "file.txt", message: "Locked by another application" }]
      })
    return Promise.reject(new Error(`Unexpected request: ${type}`))
  })
  renderFile()
  fireEvent.click(screen.getByText("Copy web link"))
  await waitFor(() => expect(boundary.error).toHaveBeenCalledWith(message))
  expect(boundary.writeText).not.toHaveBeenCalled()
})

test("an upload that does not finish reports the shared localized waiting message", async () => {
  vi.useFakeTimers()
  boundary.language = "zh-CN"
  boundary.request.mockImplementation(({ type }) => {
    if (type === "fileRemoteId") return Promise.resolve({ type: "id", data: null })
    if (type === "file")
      return Promise.resolve({ type: "file", data: { projectId: 1, path: "file.txt", state: "pending" } })
    if (type === "failedUploads") return Promise.resolve({ type: "failedUploads", data: [] })
    return Promise.resolve({ type: "done" })
  })
  renderFile()
  await act(async () => {
    fireEvent.click(screen.getByText("复制网页链接"))
    await vi.advanceTimersByTimeAsync(20_000)
  })
  expect(boundary.error).toHaveBeenCalledWith(expect.stringContaining("这个文件还在上传"))
  expect(boundary.error).not.toHaveBeenCalledWith(expect.stringContaining("请先上传文件"))
  expect(boundary.writeText).not.toHaveBeenCalled()
})

for (const [label, url] of [
  ["Copy web link", "https://web.test/file/42"],
  ["Copy desktop link", "alwith://file/42"]
]) {
  test(`${label} uses the system clipboard after awaiting a remote id`, async () => {
    boundary.request.mockImplementation(async () => {
      await Promise.resolve()
      return { type: "id", data: "42" }
    })
    boundary.writeText.mockResolvedValue(undefined)
    const browserWrite = vi.fn().mockRejectedValue(new Error("User activation expired"))
    vi.stubGlobal("navigator", { clipboard: { writeText: browserWrite } })
    render(
      <DriveTreeActions
        path="/drive/file.txt"
        isDirectory={false}
        onSharing={vi.fn()}
        onCondense={vi.fn()}
        onMove={vi.fn()}
        onPublish={vi.fn()}
        saveDocument={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText(label))
    await waitFor(() => expect(boundary.writeText).toHaveBeenCalledWith(url))
    expect(browserWrite).not.toHaveBeenCalled()
  })
}

test("a system clipboard failure is shown to the user", async () => {
  boundary.request.mockResolvedValue({ type: "id", data: "42" })
  boundary.writeText.mockRejectedValue(new Error("Clipboard unavailable"))
  render(
    <DriveTreeActions
      path="/drive/file.txt"
      isDirectory={false}
      onSharing={vi.fn()}
      onCondense={vi.fn()}
      onMove={vi.fn()}
      onPublish={vi.fn()}
      saveDocument={vi.fn()}
    />
  )
  fireEvent.click(screen.getByText("Copy web link"))
  await waitFor(() => expect(boundary.error).toHaveBeenCalledWith("Error: Clipboard unavailable"))
})

test("publishing retains the cloud placeholder path until confirmation", () => {
  const publish = vi.fn()
  render(
    <DriveTreeActions
      path="/drive/file.txt.yupcloud"
      isDirectory={false}
      onSharing={vi.fn()}
      onCondense={vi.fn()}
      onMove={vi.fn()}
      onPublish={publish}
      saveDocument={vi.fn()}
    />
  )
  fireEvent.click(screen.getByText("Publish to…"))
  expect(publish).toHaveBeenCalledWith("/drive/file.txt.yupcloud", "file")
})
