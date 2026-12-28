import { expect, test, vi } from "bun:test"

import { abandonedDrafts, rememberDrafts, trackDraftLeases } from "../draft-leases"

function memory(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [["alwith.device.draft-sessions", initial]])
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value)
  }
}

test("a reloaded page releases the drafts of the page before it", () => {
  const store = memory()
  rememberDrafts(store, ["old-draft"])
  const release = vi.fn((_: string) => Promise.resolve())
  let drafts = ["new-draft"]
  let changed = () => {}
  trackDraftLeases(
    store,
    () => drafts,
    (listener) => (changed = listener),
    release,
    () => {}
  )
  expect(release.mock.calls).toEqual([["old-draft"]])
  expect(abandonedDrafts(store)).toEqual(["new-draft"])

  // Sending the draft makes it a conversation: it leaves the record, so a later reload keeps its device.
  drafts = []
  changed()
  expect(abandonedDrafts(store)).toEqual([])
})

test("a draft the new page still holds keeps its simulator", () => {
  const store = memory(JSON.stringify(["kept", "gone"]))
  const release = vi.fn((_: string) => Promise.resolve())
  trackDraftLeases(
    store,
    () => ["kept"],
    () => {},
    release,
    () => {}
  )
  expect(release.mock.calls).toEqual([["gone"]])
})

test("a failed release is reported, not thrown", async () => {
  const store = memory(JSON.stringify(["gone"]))
  const report = vi.fn()
  trackDraftLeases(
    store,
    () => [],
    () => {},
    () => Promise.reject(new Error("closed")),
    report
  )
  await Promise.resolve()
  await Promise.resolve()
  expect(report).toHaveBeenCalledTimes(1)
})

test("a first run has nothing to release and a corrupt record is an error", () => {
  expect(abandonedDrafts(memory())).toEqual([])
  expect(() => abandonedDrafts(memory('{"a":1}'))).toThrow()
})
