import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import { abandonedDrafts, rememberDrafts, trackDraftLeases } from "../draft-leases"

function memory(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [["alwith.device.draft-sessions", initial]])
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value)
  }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test("after a reload the new draft of a slot inherits what the old one held", () => {
  const store = memory()
  rememberDrafts(store, { "old-draft": "main" })
  const release = vi.fn((_: string) => Promise.resolve())
  const inherit = vi.fn((_from: string, _to: string) => Promise.resolve())
  let drafts: Record<string, string> = { "new-draft": "main" }
  let changed = () => {}
  trackDraftLeases(
    store,
    () => drafts,
    (listener) => (changed = listener),
    release,
    inherit,
    () => {}
  )
  expect(inherit.mock.calls).toEqual([["old-draft", "new-draft"]])
  expect(release).not.toHaveBeenCalled()
  expect(abandonedDrafts(store)).toEqual({ "new-draft": "main" })

  // Sending the draft makes it a conversation: it leaves the record, so a later reload keeps its device.
  drafts = {}
  changed()
  expect(abandonedDrafts(store)).toEqual({})
})

test("a draft prepared after the page loaded still inherits", () => {
  const store = memory(JSON.stringify({ "old-draft": "main" }))
  const release = vi.fn((_: string) => Promise.resolve())
  const inherit = vi.fn((_from: string, _to: string) => Promise.resolve())
  let drafts: Record<string, string> = {}
  let changed = () => {}
  trackDraftLeases(
    store,
    () => drafts,
    (listener) => (changed = listener),
    release,
    inherit,
    () => {}
  )
  expect(inherit).not.toHaveBeenCalled()
  // Not settled yet, so another reload would still find it.
  expect(abandonedDrafts(store)).toEqual({ "old-draft": "main" })

  drafts = { "chat-draft": "chat" }
  changed()
  expect(inherit).not.toHaveBeenCalled()

  drafts = { "chat-draft": "chat", "new-draft": "main" }
  changed()
  expect(inherit.mock.calls).toEqual([["old-draft", "new-draft"]])
  vi.advanceTimersByTime(60_000)
  expect(release).not.toHaveBeenCalled()
  expect(abandonedDrafts(store)).toEqual({ "chat-draft": "chat", "new-draft": "main" })
})

test("a draft whose slot gets no successor is released", () => {
  const store = memory(JSON.stringify({ "old-draft": "main" }))
  const release = vi.fn((_: string) => Promise.resolve())
  const inherit = vi.fn((_from: string, _to: string) => Promise.resolve())
  trackDraftLeases(
    store,
    () => ({}),
    () => {},
    release,
    inherit,
    () => {},
    1000
  )
  expect(release).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1000)
  expect(release.mock.calls).toEqual([["old-draft"]])
  expect(inherit).not.toHaveBeenCalled()
  expect(abandonedDrafts(store)).toEqual({})
})

test("a draft the new page still holds keeps its simulator", () => {
  const store = memory(JSON.stringify({ kept: "main" }))
  const release = vi.fn((_: string) => Promise.resolve())
  const inherit = vi.fn((_from: string, _to: string) => Promise.resolve())
  trackDraftLeases(
    store,
    () => ({ kept: "main" }),
    () => {},
    release,
    inherit,
    () => {}
  )
  vi.advanceTimersByTime(60_000)
  expect(release).not.toHaveBeenCalled()
  expect(inherit).not.toHaveBeenCalled()
})

test("drafts recorded before slots were kept are released", () => {
  const store = memory(JSON.stringify(["gone"]))
  const release = vi.fn((_: string) => Promise.resolve())
  trackDraftLeases(
    store,
    () => ({ "new-draft": "main" }),
    () => {},
    release,
    () => Promise.resolve(),
    () => {}
  )
  expect(release.mock.calls).toEqual([["gone"]])
})

test("a failed hand-over is reported, not thrown", async () => {
  vi.useRealTimers()
  const store = memory(JSON.stringify({ gone: "main" }))
  const report = vi.fn()
  trackDraftLeases(
    store,
    () => ({ next: "main" }),
    () => {},
    () => Promise.resolve(),
    () => Promise.reject(new Error("closed")),
    report
  )
  await Promise.resolve()
  await Promise.resolve()
  expect(report).toHaveBeenCalledTimes(1)
})

test("a record that is not drafts is refused", () => {
  expect(() => abandonedDrafts(memory(JSON.stringify({ id: 1 })))).toThrow()
  expect(() => abandonedDrafts(memory(JSON.stringify("x")))).toThrow()
})
