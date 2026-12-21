import { afterEach, expect, test, vi } from "bun:test"

import { CodexMarkdownRenderer } from "@alwith/module-chat/markdown"
import type { MarkdownWorkerRequest } from "@alwith/module-chat/markdown-parser"
import { createStreamingMarkdownLexer } from "@alwith/module-chat/streaming-markdown"
import { act, cleanup, render } from "@testing-library/react"
import { flushSync } from "react-dom"

class DelayedWorker {
  static instance: DelayedWorker
  onmessage: ((event: MessageEvent) => void) | null = null
  private request: Extract<MarkdownWorkerRequest, { type: "parse" }> | null = null
  private lexer = createStreamingMarkdownLexer()
  constructor() {
    DelayedWorker.instance = this
  }
  postMessage(request: MarkdownWorkerRequest) {
    if (request.type === "parse") this.request = request
  }
  terminate() {}
  reply() {
    if (this.request === null || this.onmessage === null) throw new Error("No pending parse")
    const request = this.request
    this.request = null
    this.onmessage(
      new MessageEvent("message", {
        data: {
          clientId: request.clientId,
          revision: request.revision,
          ok: true,
          tokens: this.lexer.parse(request.source)
        }
      })
    )
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const host = { theme: "light" as const, copyLabel: "Copy", openLink: () => {} }

test("shows the complete answer while parsing is delayed and commits final Markdown without a transition", async () => {
  vi.stubGlobal("Worker", DelayedWorker)
  const full = "**同一个 bug 不在 Codex CLI。**\n\n这是完整回答的最后一段。"
  const view = render(<CodexMarkdownRenderer text="**同" streaming host={host} />)
  await act(() => {
    DelayedWorker.instance.reply()
    return Promise.resolve()
  })
  expect(view.container.textContent).toBe("同")

  view.rerender(<CodexMarkdownRenderer text={full} streaming={false} host={host} />)
  // Completion immediately exposes the whole answer while the worker is still busy.
  expect(view.container.querySelector("[data-markdown-pending]")?.textContent).toBe(full)
  expect(view.container.querySelector("[data-markdown-pending]")).not.toBeNull()
  expect(view.container.querySelector("[data-streaming=true]")).toHaveAttribute("hidden")

  await act(() => {
    flushSync(() => DelayedWorker.instance.reply())
    expect(view.container.textContent).toContain("这是完整回答的最后一段。")
    expect(view.container.querySelector("strong")?.textContent).toBe("同一个 bug 不在 Codex CLI。")
    expect(view.container.querySelector("[data-markdown-pending]")).toBeNull()
    return Promise.resolve()
  })
  expect(view.container.textContent).toContain("这是完整回答的最后一段。")
  expect(view.container.querySelector("[data-streaming=true]")).toBeNull()
})
