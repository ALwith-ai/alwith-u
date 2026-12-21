import { beforeEach, expect, test, vi } from "bun:test"

import { createWorkspaceStateStore } from "../workspace-state"

beforeEach(() => localStorage.clear())

test("restores project tabs and tree preferences without persisting document bodies", async () => {
  const store = createWorkspaceStateStore()
  await store.save("/a", {
    tabs: [{ path: "/a/one.md", pinned: true }],
    activePath: "/a/one.md",
    expanded: ["/a", "/a/docs"],
    showIgnored: false,
    iconTheme: "material-icon-theme"
  })
  expect(await createWorkspaceStateStore().load("/a")).toEqual({
    tabs: [{ path: "/a/one.md", pinned: true }],
    activePath: "/a/one.md",
    expanded: ["/a", "/a/docs"],
    showIgnored: false,
    iconTheme: "material-icon-theme"
  })
  expect(await store.load("/b")).toBeNull()
  expect(localStorage.getItem("workspace:/a")).not.toContain("text")
})

test("restores outside preview tabs while keeping expanded directories within the project", async () => {
  const store = createWorkspaceStateStore()
  const state = {
    tabs: [{ path: "/b/preview.txt", pinned: true }],
    tabLayout: { tabs: [{ kind: "file" as const, path: "/b/preview.txt" }], activeIndex: 0 },
    activePath: "/b/preview.txt",
    expanded: ["/a", "/a/docs"],
    showIgnored: false,
    iconTheme: "vscode-icons" as const
  }
  await store.save("/a", state)
  expect(await store.load("/a")).toEqual(state)
  await expect(store.save("/a", { ...state, expanded: ["/a", "/b"] })).rejects.toThrow("Invalid workspace preferences")
})

test("retired per-project hidden visibility cannot override the global preference", async () => {
  localStorage.setItem(
    "workspace:/a",
    JSON.stringify({
      tabs: [],
      activePath: null,
      expanded: ["/a"],
      showHidden: true,
      showIgnored: false,
      iconTheme: "vscode-icons"
    })
  )
  expect(await createWorkspaceStateStore().load("/a")).not.toHaveProperty("showHidden")
})

test("propagates failed persistence and allows a later save", async () => {
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new Error("disk full")
  })
  const store = createWorkspaceStateStore()
  const state = {
    tabs: [],
    activePath: null,
    expanded: ["/a"],
    showIgnored: false,
    iconTheme: "vscode-icons" as const
  }
  await expect(store.save("/a", state)).rejects.toThrow("disk full")
  await store.save("/a", state)
  expect(await store.load("/a")).toEqual(state)
  write.mockRestore()
})

test("rejects malformed mixed-tab state and relative file tabs", async () => {
  const state = {
    tabs: [],
    activePath: null,
    expanded: ["/a"],
    showIgnored: false,
    iconTheme: "vscode-icons"
  }
  for (const tabLayout of [
    { tabs: [{ kind: "file", path: "../b/secret.txt" }], activeIndex: 0 },
    { tabs: [{ kind: "new" }], activeIndex: 1 },
    { tabs: [{ kind: "new" }], activeIndex: -1 },
    { tabs: [{ kind: "unknown" }], activeIndex: 0 },
    {
      tabs: [
        { kind: "file", path: "/a/file.txt" },
        { kind: "file", path: "/a/file.txt" }
      ],
      activeIndex: 0
    }
  ]) {
    localStorage.setItem("workspace:/a", JSON.stringify({ ...state, tabLayout }))
    await expect(createWorkspaceStateStore().load("/a")).rejects.toThrow()
  }
})
