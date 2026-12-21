import { beforeEach, expect, test, vi } from "bun:test"

import type { SettingsSnapshot } from "@/lib/settings-store"

let snapshot: SettingsSnapshot
let listeners: ((keys: string[]) => void)[]
// Each test opens the window's store afresh, over a settings store of its own.
let settingsStore: (typeof import("@/lib/settings-store"))["settingsStore"]
beforeEach(async () => {
  vi.restoreAllMocks()
  vi.resetModules()
  ;({ settingsStore } = await import("@/lib/settings-store"))
  snapshot = { revision: 100, values: {}, browserMigrated: true }
  listeners = []
  vi.spyOn(settingsStore, "read").mockImplementation(() => Promise.resolve(snapshot))
  vi.spyOn(settingsStore, "subscribe").mockImplementation((listener) => {
    listeners.push(listener)
    return () => true
  })
})
const writes = (fail?: Error) =>
  vi.spyOn(settingsStore, "write").mockImplementation((request) => {
    if (fail) return Promise.reject(fail)
    expect(request.expectedRevision).toBe(snapshot.revision)
    snapshot = { ...snapshot, revision: snapshot.revision + 1, values: { ...snapshot.values, ...request.changes } }
    return Promise.resolve(snapshot)
  })
const open = async () => {
  const { collections } = await import("../collections")
  await collections().ready
  return collections()
}

test("concurrent actions are saved in order against the revision just read, without session metadata", async () => {
  writes()
  const store = await open()
  await Promise.all([
    store.dispatch({ type: "create", id: "a", name: "Alpha", sessionId: "chat" }),
    store.dispatch({ type: "create", id: "b", name: "Beta" }),
    store.dispatch({ type: "add", collectionId: "b", sessionId: "chat" })
  ])
  expect(store.getState().collections.b?.sessionIds).toEqual(["chat"])
  expect(snapshot.revision).toBe(103)
  expect(snapshot.values["collections.data"]).not.toHaveProperty("sessionMeta")
})

test("a refused save keeps what is shown and does not block the next action", async () => {
  const write = writes(new Error("Settings changed in another window; reload and retry"))
  const store = await open()
  await expect(store.dispatch({ type: "create", id: "a", name: "Alpha" })).rejects.toThrow("another window")
  expect(store.getState().collections.a).toBeUndefined()
  write.mockRestore()
  writes()
  await store.dispatch({ type: "create", id: "b", name: "Beta" })
  expect(store.getState().collections.b?.name).toBe("Beta")
})

test("another window's change to the saved collections is read again", async () => {
  writes()
  const store = await open()
  await store.dispatch({ type: "create", id: "a", name: "Alpha" })
  const saved = snapshot.values["collections.data"] as {
    collections: Record<string, { name: string }>
    order: string[]
  }
  snapshot = {
    ...snapshot,
    revision: snapshot.revision + 1,
    values: {
      "collections.data": {
        ...saved,
        collections: { ...saved.collections, a: { ...saved.collections.a, name: "Renamed" } }
      }
    }
  }
  for (const listener of listeners) listener(["appearance.theme"])
  await store.reload()
  expect(store.getState().collections.a?.name).toBe("Renamed")
  snapshot = { ...snapshot, values: { "collections.data": { ...saved } } }
  for (const listener of listeners) listener(["collections.data"])
  await vi.waitFor(() => expect(store.getState().collections.a?.name).toBe("Alpha"))
})
