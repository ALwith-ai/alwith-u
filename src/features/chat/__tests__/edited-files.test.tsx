import { afterEach, expect, test } from "bun:test"

import type { DiffChange } from "@agentclientprotocol/sdk/experimental/v2"
import { applyUpdate, createSession, type Session, type ToolItem } from "@alwith/module-chat/client"
import { act, cleanup, fireEvent } from "@testing-library/react"

import { initI18n } from "@/lib/i18n"

import { renderTimeline } from "./timeline-host"

await initI18n("en")
afterEach(cleanup)

const root = String.raw`C:\projects\alwith\alwith-u`

type FileEdit = Extract<DiffChange, { operation: "modify" | "add" | "delete" }>

function edit(change: FileEdit, hunk: string): ToolItem["content"][number] {
  const { operation, path } = change
  // The adapter quotes absolute Windows paths in Git headers only.
  const name = JSON.stringify(path)
  const source = operation === "add" ? "/dev/null" : name
  const target = operation === "delete" ? "/dev/null" : name
  return {
    type: "diff",
    changes: [change],
    patch: {
      format: "git_patch",
      text: `diff --git ${name} ${name}\n--- ${source}\n+++ ${target}\n${hunk}\n`
    }
  }
}

function editedSession(content: ToolItem["content"]): Session {
  const session = applyUpdate(createSession("edit-counts", root), {
    sessionUpdate: "user_message",
    messageId: "request",
    content: [{ type: "text", text: "Update files" }]
  })
  return applyUpdate(session, {
    sessionUpdate: "tool_call_update",
    toolCallId: "edit",
    name: "apply_patch",
    title: "Edit files",
    kind: "edit",
    status: "completed",
    content
  })
}

test("counts quoted Windows patches per file, including hidden rows and repeated edits", async () => {
  const path = `${root}\\node_modules\\@nyssance\\tauri-runtime-cef\\rust\\Cargo.toml`
  const session = editedSession([
    edit({ path, operation: "modify" }, "@@ -1 +1,2 @@\n-old\n+new\n+extra"),
    edit({ path: `${root}\\src\\client\\mod.rs`, operation: "add" }, "@@ -0,0 +1 @@\n+new"),
    edit({ path: `${root}\\src\\webview.rs`, operation: "delete" }, "@@ -1,2 +0,0 @@\n-old\n-obsolete"),
    edit({ path: `${root}\\more files\\说明.md`, operation: "modify" }, "@@ -1 +1 @@\n-before\n+after"),
    edit({ path, operation: "modify" }, "@@ -2 +2 @@\n-extra\n+final"),
    edit({ path: `${root}\\src\\lib.rs`, operation: "modify" }, "@@ -1 +1 @@\n-old\n+new"),
    edit({ path: `${root}\\src\\nested\\lib.rs`, operation: "add" }, "@@ -0,0 +1,2 @@\n+one\n+two"),
    edit({ path: `${root}\\src\\old.rs`, operation: "delete" }, "@@ -1 +0,0 @@\n-last")
  ])
  const view = renderTimeline(session)
  await act(async () => {})
  const counts = (): (string | null)[] =>
    Array.from(view.container.querySelectorAll(".codex-edited-file-counts"), (row) => row.textContent)
  expect(view.container.querySelector(".codex-edited-files-total")).toHaveTextContent("+8-7")
  expect(counts()).toEqual(["+3-2", "+1-0", "+0-2"])
  fireEvent.click(view.getByRole("button", { name: "Show 4 more files" }))
  expect(counts()).toEqual(["+3-2", "+1-0", "+0-2", "+1-1", "+1-1", "+2-0", "+0-1"])
})

test("keeps relative Git sections separate on replay, including lines that resemble headers", async () => {
  const session = editedSession([
    {
      type: "diff",
      changes: [
        { operation: "modify", path: `${root}\\src\\a.txt` },
        { operation: "delete", path: `${root}\\src\\b.txt` }
      ],
      patch: {
        format: "git_patch",
        text: [
          "diff --git a/src/a.txt b/src/a.txt",
          "--- a/src/a.txt",
          "+++ b/src/a.txt",
          "@@ -1 +1,2 @@",
          "--- before",
          "+++ after",
          "+extra",
          "diff --git a/src/b.txt b/src/b.txt",
          "--- a/src/b.txt",
          "+++ /dev/null",
          "@@ -1 +0,0 @@",
          "-gone"
        ].join("\r\n")
      }
    }
  ])
  const view = renderTimeline({ ...session, items: session.items.map((item) => ({ ...item, replayed: true })) })
  await act(async () => {})
  const rows = view.container.querySelectorAll(".codex-edited-file-counts")
  expect(rows[0]).toHaveTextContent("+2-1")
  expect(rows[1]).toHaveTextContent("+0-1")
  expect(view.container.querySelector(".codex-edited-files-total")).toHaveTextContent("+2-2")
})
