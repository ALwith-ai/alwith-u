import { afterEach, describe, expect, test, vi } from "bun:test"

import { commands } from "@alwith/module-chat/commands"
import { desktopLoadImage } from "@alwith/module-chat/desktop"
import { CodexMarkdownRenderer, type MarkdownHost } from "@alwith/module-chat/markdown"
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { ChatWorkerStub } from "./chat-worker-stub"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Desktop Markdown through the shared chat package", () => {
  const host: MarkdownHost = { theme: "light", copyLabel: "Copy", openLink: () => {} }

  test("streaming code keeps highlighted nodes and queues only the unfinished line and new text", async () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    const requests: string[] = []
    const pending: (() => void)[] = []
    class DelayedWorker extends ChatWorkerStub {
      override postMessage(message: Parameters<ChatWorkerStub["postMessage"]>[0]) {
        if (!("code" in message)) return super.postMessage(message)
        requests.push(message.code)
        pending.push(() => super.postMessage(message))
      }
    }
    vi.stubGlobal("Worker", DelayedWorker)
    const heading = "## 四、技术准则"
    const block = (code: string, streaming = true) => (
      <CodexMarkdownRenderer text={`\`\`\`markdown\n${code}\n\`\`\``} streaming={streaming} host={host} />
    )
    const view = render(block(heading))
    await waitFor(() => expect(requests).toEqual([heading]))
    const flush = () => {
      const reply = pending.shift()
      if (!reply) throw new Error("Expected a pending highlight")
      act(reply)
    }
    flush()
    const title = view.container.querySelector(".hljs-section")
    expect(title).toHaveTextContent(heading)
    const code = view.container.querySelector("code")
    const list = `${heading}\n1. first`
    view.rerender(block(list))
    await waitFor(() => expect(code?.textContent).toBe(list))
    const full = `${list} item\n2. <img src=x>`
    view.rerender(block(full))
    await waitFor(() => expect(code?.textContent).toBe(full))
    expect(view.container.querySelector(".hljs-section")).toBe(title)
    expect(requests).toEqual([heading, "1. first"])
    flush()
    flush()
    flush()
    expect(requests.slice(2)).toEqual(["1. first item\n", "2. <img src=x>"])
    expect(view.container.querySelector(".hljs-section")).toBe(title)
    expect(code?.textContent).toBe(full)
    expect(code?.querySelector("img")).toBeNull()
    view.rerender(block(full, false))
    await waitFor(() => expect(requests.at(-1)).toBe(full))
    expect(view.container.querySelector(".hljs-section")).toBe(title)
    flush()
    expect(code?.textContent).toBe(full)
    expect(code?.querySelectorAll(".hljs-bullet")).toHaveLength(2)
  })

  test("renders Desktop formatting with the host's file-link action", () => {
    const openLink = vi.fn(() => {})
    const view = render(
      <CodexMarkdownRenderer text="**Shared** [file](/tmp/readme.md:12)" host={{ ...host, openLink }} />
    )
    expect(view.container.querySelector("strong")?.textContent).toBe("Shared")
    fireEvent.click(view.getByRole("link", { name: "file" }))
    expect(openLink).toHaveBeenCalledWith("/tmp/readme.md:12")
  })

  test("rejects active links without asking the host to open them", () => {
    const view = render(<CodexMarkdownRenderer text="[bad](javascript:alert%281%29)" host={host} />)
    expect(view.queryByRole("link")).toBeNull()
    expect(view.container.textContent).toBe("bad")
  })

  test("updates final text and keeps the Desktop token-tree classes", () => {
    const view = render(<CodexMarkdownRenderer text="First" host={host} />)
    view.rerender(<CodexMarkdownRenderer text="Second **answer**" host={host} />)
    expect(view.container.querySelector(".codex-markdown-content")?.textContent).toBe("Second answer")
    expect(view.container.querySelector("strong")?.textContent).toBe("answer")
  })

  test("appending table text fades only the new fragment without restarting the previous fade", async () => {
    vi.spyOn(performance, "now").mockReturnValue(100)
    const prefix = "| Name | Value |\n| --- | --- |\n| A | start"
    const view = render(<CodexMarkdownRenderer text={prefix} streaming host={host} />)
    const selector = "tbody td:last-child .codex-markdown-fade"
    const original = view.container.querySelector(selector)
    expect(original).toHaveTextContent("start")
    view.rerender(<CodexMarkdownRenderer text={`${prefix}ing |`} streaming host={host} />)
    await waitFor(() => expect(view.container.querySelectorAll(selector)).toHaveLength(2))
    const fragments = view.container.querySelectorAll(selector)
    expect(fragments[0]).toBe<unknown>(original)
    expect(fragments[1]).toHaveTextContent("ing")
  })

  test("loads both local images in a comparison table through the native image reader", async () => {
    const preview = vi.spyOn(commands, "previewFile").mockResolvedValue({
      kind: "image",
      data: "cG5n",
      mimeType: "image/png"
    })
    const view = render(
      <CodexMarkdownRenderer
        host={{ ...host, loadImage: desktopLoadImage }}
        text={
          "| Side | Soft |\n| --- | --- |\n| ![Side](/Users/test/.codex/generated_images/side.png) | ![Soft](/Users/test/.codex/generated_images/soft.png) |"
        }
      />
    )
    await waitFor(() => expect(view.container.querySelectorAll("td img")).toHaveLength(2))
    expect(preview).toHaveBeenCalledWith("/Users/test/.codex/generated_images/side.png")
    expect(preview).toHaveBeenCalledWith("/Users/test/.codex/generated_images/soft.png")
    for (const image of view.container.querySelectorAll("td img")) {
      expect(image).toHaveAttribute("src", "data:image/png;base64,cG5n")
    }
  })
})

test("renders dollar and backslash math while preserving code examples and currency", () => {
  const view = render(
    <CodexMarkdownRenderer
      host={{ theme: "dark", copyLabel: "Copy", openLink: () => {} }}
      text={String.raw`Inline $x^2$ and \(a+b\).

$$\int_0^1 x^2 dx=\frac{1}{3}$$

\[\begin{pmatrix}1&2\\3&4\end{pmatrix}\]

Price $10 and $20. Code: ${"`\\(literal\\)`"}`}
    />
  )
  expect(view.container.querySelectorAll(".katex")).toHaveLength(4)
  expect(view.container.querySelectorAll(".katex-display")).toHaveLength(2)
  expect(view.container.querySelector(".codex-markdown-inline-code")?.textContent).toBe(String.raw`\(literal\)`)
  expect(view.container.textContent).toContain("Price $10 and $20")
})

test("code-block copy waits for the host clipboard and reports failures without confirming success", async () => {
  vi.stubGlobal("IntersectionObserver", undefined)
  let finish!: () => void
  const copyText = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const onCopyError = vi.fn()
  const host: MarkdownHost = { theme: "light", copyLabel: "Copy code", openLink: () => {}, copyText, onCopyError }
  const view = render(<CodexMarkdownRenderer text={"```js\nconst value = 42\n```"} host={host} />)
  const button = await view.findByRole("button", { name: "Copy code" })
  fireEvent.click(button)
  await waitFor(() => expect(copyText).toHaveBeenCalledWith("const value = 42"))
  expect(button.querySelector(".lucide-check")).toBeNull()
  await act(() => Promise.try(() => finish()))
  expect(button.querySelector(".lucide-check")).not.toBeNull()
  const failure = new Error("Native clipboard unavailable")
  copyText.mockRejectedValueOnce(failure)
  fireEvent.click(button)
  await waitFor(() => expect(onCopyError).toHaveBeenCalledWith(failure))
  expect(button.querySelector(".lucide-check")).toBeNull()
})
