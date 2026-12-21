import { afterEach, expect, test, vi } from "bun:test"

import { addPrompt, CodexClient, createSession } from "@alwith/module-chat/client"
import { filterSlashCommands } from "@alwith/module-chat/completion-filter"
import {
  Composer as SharedComposer,
  type ComposerProps,
  type ConversationHost,
  ConversationProvider,
  drafts
} from "@alwith/module-chat/conversation"
import { chatLocales } from "@alwith/module-chat/locales"
import { CodexMarkdownRenderer } from "@alwith/module-chat/markdown"
import { SessionTimeline } from "@alwith/module-chat/session-timeline"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18next from "i18next"

import { pluginCreatorDraft, pluginCreatorPrompt } from "@/features/plugins/plugin-creator"
import { skillCreatorDraft } from "@/features/plugins/skill-creator"
import { skillIconSrc } from "@/features/plugins/skill-icon"
import { routeHistory } from "@/features/workspace/editor-shortcuts"
import zhCN from "@/locales/zh-CN.json"

const translations = i18next.createInstance()
await translations.init({ lng: "zh-CN", resources: { "zh-CN": { translation: chatLocales["zh-CN"] } } })
const client = new CodexClient(
  () => {
    throw new Error("Native Runtime is disabled in this test")
  },
  { agentId: "test", launch: { engine: "preview" } }
)
const host: ConversationHost = {
  t: (key, values) => translations.t(key, values ?? {}),
  i18n: { language: "zh-CN" },
  theme: "light",
  openLink: () => {},
  Markdown: ({ text }) => <p>{text}</p>
}
function Composer({ presentationHost = host, ...props }: ComposerProps & { presentationHost?: ConversationHost }) {
  return (
    <ConversationProvider client={client} host={presentationHost}>
      <SharedComposer {...props} predictions={false} />
    </ConversationProvider>
  )
}
afterEach(() => {
  vi.restoreAllMocks()
  drafts.clear()
})
const session = {
  ...createSession("add-menu", "/tmp"),
  attached: true,
  commands: [
    { type: "command" as const, name: "review", description: "Review changes", input: null },
    { type: "command" as const, name: "$deploy", description: "Ship a release", input: null }
  ]
}
async function open() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "添加附件、命令或应用" }))
  })
  await screen.findByRole("listbox", { name: "添加附件、命令或应用" })
}

test("the installed shared composer exposes one grouped picker", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({
    apps: [
      { id: "sites", runtimeName: "Sites", enabled: true, callable: true },
      { id: "blocked", runtimeName: "Blocked", enabled: true, callable: false }
    ]
  } as Awaited<ReturnType<typeof client.installedApps>>)
  render(<Composer session={session} />)
  expect(screen.queryByRole("button", { name: "命令" })).toBeNull()
  expect(screen.queryByRole("button", { name: "应用" })).toBeNull()
  await open()
  expect(screen.getByText("附件与命令")).toBeInTheDocument()
  expect(screen.getByText("技能")).toBeInTheDocument()
  expect(await screen.findByRole("option", { name: "Sites" })).toBeInTheDocument()
  expect(screen.queryByText("Blocked")).toBeNull()
  expect(screen.getByRole("option", { name: /review/ }).closest('[role="group"]')).toBe(
    screen.getByRole("option", { name: "添加附件…" }).closest('[role="group"]')
  )
})

test("choosing a skill preserves its dollar marker and the draft without sending", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  const submit = vi.fn(async () => {})
  render(<Composer session={session} onSubmit={submit} />)
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Keep my text" } })
  await open()
  const skill = screen.getByRole("option", { name: /deploy/ })
  expect(skill).not.toHaveTextContent("$deploy")
  fireEvent.click(skill)
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("Keep my text $deploy "))
  expect(screen.getByRole("textbox").querySelector('[data-inline-skill="$deploy"]')).toHaveTextContent("deploy")
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() => expect(submit).toHaveBeenCalledWith([{ type: "text", text: "Keep my text $deploy" }]))
})

test("app selection still submits a structured reference from the same picker", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({
    apps: [{ id: "sites", runtimeName: "Sites", enabled: true, callable: true }]
  } as Awaited<ReturnType<typeof client.installedApps>>)
  const submit = vi.fn(async () => {})
  render(<Composer session={session} onSubmit={submit} />)
  await open()
  fireEvent.click(await screen.findByRole("option", { name: "Sites" }))
  expect(screen.getByRole("textbox")).toHaveValue(" ")
  expect((screen.getByRole("textbox") as HTMLTextAreaElement).selectionStart).toBe(1)
  await waitFor(() => expect(screen.queryByRole("listbox", { name: "添加附件、命令或应用" })).toBeNull())
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith([
      { type: "resource_link", name: "Sites", uri: "app://sites" },
      { type: "text", text: "[$Sites](app://sites)" }
    ])
  )
})

test("the Plugin Creator draft selects the inline chip and submits its plugin only after Send", async () => {
  drafts.set(session.id, pluginCreatorDraft("帮我创建一个插件", null))
  const send = vi.fn()
  render(
    <Composer
      session={session}
      onSubmit={async (prompt) => {
        send(pluginCreatorPrompt(prompt))
      }}
    />
  )
  const editor = screen.getByRole("textbox")
  expect(editor).toHaveValue(" 帮我创建一个插件")
  expect(editor.textContent?.startsWith("Plugin Creator")).toBe(true)
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith([
      { type: "resource_link", name: "Plugin Creator", uri: "plugin://plugin-creator@openai-curated-remote" },
      { type: "text", text: "[$Plugin Creator](app://connector_openai_plugin_creator) 帮我创建一个插件" }
    ])
  )
})

test("the skill creation draft renders a skill reference and waits for Send", async () => {
  const draftTranslations = i18next.createInstance()
  await draftTranslations.init({ lng: "zh-CN", resources: { "zh-CN": { translation: zhCN } } })
  const draft = skillCreatorDraft(draftTranslations.t)
  drafts.set(session.id, draft)
  const submit = vi.fn(async () => {})
  render(
    <Composer
      presentationHost={{ ...host, skillIcon: skillIconSrc }}
      session={{
        ...session,
        commands: [...session.commands, { type: "command", name: "$skill-creator", description: "Create a skill" }]
      }}
      onSubmit={submit}
    />
  )
  const editor = screen.getByRole("textbox")
  expect(editor).toHaveValue("用 $skill-creator 帮我创建一个技能。以聊天的方式交流，先问我这个技能要做什么。")
  expect(editor.querySelector('[data-inline-skill="$skill-creator"]')).toHaveTextContent("skill-creator")
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() => expect(submit).toHaveBeenCalledWith([{ type: "text", text: draft.text }]))
})

test("the attachment action opens the existing picker without sending the draft", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  const submit = vi.fn(async () => {})
  const view = render(<Composer session={session} onSubmit={submit} />)
  expect(screen.queryByRole("button", { name: "添加图片" })).toBeNull()
  const fileInput = view.container.querySelector<HTMLInputElement>('input[type="file"]')!
  const pick = vi.spyOn(fileInput, "click").mockImplementation(() => {})
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Keep my draft" } })
  await open()
  fireEvent.click(screen.getByRole("option", { name: "添加附件…" }))
  expect(pick).toHaveBeenCalledOnce()
  expect(screen.getByRole("textbox")).toHaveValue("Keep my draft")
  expect(submit).not.toHaveBeenCalled()
})

test.each(["plain", "inline"])(
  "the %s composer keeps an image when backspacing past an empty draft",
  async (editor) => {
    const view = render(<Composer session={session} />)
    const fileInput = view.container.querySelector<HTMLInputElement>('input[type="file"]')!
    const pick = vi.spyOn(fileInput, "click").mockImplementation(() => {})
    await open()
    fireEvent.click(screen.getByRole("option", { name: "添加附件…" }))
    expect(pick).toHaveBeenCalledOnce()
    fireEvent.change(fileInput, { target: { files: [new File(["png"], "reference.png", { type: "image/png" })] } })
    const remove = screen.getByRole("button", { name: "移除附件" })
    if (editor === "inline") {
      await open()
      fireEvent.click(screen.getByRole("option", { name: /deploy/ }))
      await waitFor(() =>
        expect(screen.getByRole("textbox").querySelector('[data-inline-skill="$deploy"]')).toBeTruthy()
      )
      const input = screen.getByRole("textbox") as HTMLTextAreaElement
      input.setSelectionRange(0, input.value.length)
      fireEvent.keyDown(input, { key: "Backspace" })
    }
    const input = screen.getByRole("textbox")
    expect(input).toHaveValue("")
    fireEvent.keyDown(input, { key: "Backspace", repeat: true })
    expect(remove).toBeInTheDocument()
    fireEvent.click(remove)
    expect(remove).not.toBeInTheDocument()
  }
)

test.each(["plain", "inline"])(
  "Option+Enter replaces the selection in the %s composer without sending",
  async (editor) => {
    const submit = vi.fn(async () => {})
    render(<Composer session={session} onSubmit={submit} />)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "oneXtwo" } })
    if (editor === "inline") {
      await open()
      fireEvent.click(screen.getByRole("option", { name: /deploy/ }))
      await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("oneXtwo $deploy "))
    }
    const input = screen.getByRole("textbox") as HTMLTextAreaElement
    input.setSelectionRange(3, 4)
    fireEvent.keyDown(input, { key: "Enter", altKey: true })
    expect(input).toHaveValue(editor === "inline" ? "one\ntwo $deploy " : "one\ntwo")
    expect(input.selectionStart).toBe(4)
    expect(submit).not.toHaveBeenCalled()
  }
)

test.each(["native menu", "macOS", "Windows"])(
  "%s undo restores an inline draft edit and its selection",
  async (origin) => {
    const submit = vi.fn(async () => {})
    render(<Composer session={session} onSubmit={submit} />)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "oneXtwo" } })
    await open()
    fireEvent.click(screen.getByRole("option", { name: /deploy/ }))
    const input = screen.getByRole<HTMLTextAreaElement>("textbox")
    await waitFor(() => expect(input).toHaveValue("oneXtwo $deploy "))
    input.focus()
    input.setSelectionRange(3, 4)
    fireEvent.keyDown(input, { key: "Enter", altKey: true })
    expect(input).toHaveValue("one\ntwo $deploy ")
    const history = (action: "undo" | "redo") => {
      if (origin === "native menu") act(() => routeHistory(action))
      else
        fireEvent.keyDown(input, {
          key: "z",
          metaKey: origin === "macOS",
          ctrlKey: origin === "Windows",
          shiftKey: action === "redo"
        })
    }
    history("undo")
    expect(input).toHaveValue("oneXtwo $deploy ")
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 4])
    expect(input.querySelector('[data-inline-skill="$deploy"]')).toBeInTheDocument()
    history("redo")
    expect(input).toHaveValue("one\ntwo $deploy ")
    expect(submit).not.toHaveBeenCalled()
  }
)

test("keyboard selection inserts a command without letting Enter submit the form", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  const submit = vi.fn(async () => {})
  render(<Composer session={session} onSubmit={submit} />)
  await open()
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "ArrowDown" })
  const command = screen.getByRole("option", { name: /review/ })
  await waitFor(() => expect(command).toHaveAttribute("aria-selected", "true"))
  fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("/review "))
  expect(submit).not.toHaveBeenCalled()
})

test("image creation surfaces keep their direct attachment action", () => {
  const view = render(<Composer session={session} agentControls={false} />)
  const pick = vi
    .spyOn(view.container.querySelector<HTMLInputElement>('input[type="file"]')!, "click")
    .mockImplementation(() => {})
  fireEvent.click(screen.getByRole("button", { name: "添加图片" }))
  expect(pick).toHaveBeenCalledOnce()
  expect(screen.queryByRole("listbox", { name: "添加附件、命令或应用" })).toBeNull()
})

test("all entries are present immediately without search, separators or expansion", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({
    apps: Array.from({ length: 9 }, (_, i) => ({
      id: `app-${i}`,
      runtimeName: `App ${i}`,
      enabled: true,
      callable: true
    }))
  })
  const commands = Array.from({ length: 12 }, (_, i) => ({
    type: "command" as const,
    name: `$skill-${i}`,
    description: "Skill"
  }))
  render(<Composer session={{ ...session, commands: [...session.commands, ...commands] }} />)
  await open()
  expect(screen.getByRole("option", { name: /skill-11/ })).toBeInTheDocument()
  expect(await screen.findByRole("option", { name: "App 8" })).toBeInTheDocument()
  expect(screen.queryByRole("combobox")).toBeNull()
  expect(screen.queryByRole("separator")).toBeNull()
  expect(screen.queryByText(/查看全部/)).toBeNull()
})

test("opening the add menu replaces slash suggestions and Escape keeps the draft focused", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  render(<Composer session={session} />)
  const input = screen.getByRole("textbox") as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: "/" } })
  act(() => {
    input.focus()
    input.setSelectionRange(1, 1)
    fireEvent.select(input)
  })
  await screen.findByRole("listbox")
  await open()
  expect(screen.getAllByRole("listbox")).toHaveLength(1)
  fireEvent.keyDown(input, { key: "Escape" })
  expect(screen.queryByRole("listbox", { name: "添加附件、命令或应用" })).toBeNull()
  expect(input).toHaveFocus()
  expect(input).toHaveValue("/")
})

test("slash shortcuts still filter and insert commands without submitting", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  const submit = vi.fn(async () => {})
  render(<Composer session={session} onSubmit={submit} />)
  const input = screen.getByRole("textbox") as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: "/rev" } })
  act(() => {
    input.focus()
    input.setSelectionRange(4, 4)
    fireEvent.select(input)
  })
  expect(await screen.findByRole("option", { name: /review/ })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: /deploy/ })).toBeNull()
  fireEvent.keyDown(input, { key: "Tab" })
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("/review "))
  expect(submit).not.toHaveBeenCalled()
})

async function slash(query = "/") {
  const input = screen.getByRole("textbox") as HTMLTextAreaElement
  fireEvent.change(input, { target: { value: query } })
  act(() => {
    input.focus()
    input.setSelectionRange(query.length, query.length)
    fireEvent.select(input)
  })
  await screen.findByRole("listbox")
  return input
}

test("command search matches titles, IDs and aliases at word boundaries", () => {
  const commands = [
    { name: "review", title: "Code Review", id: "inspect-diff", searchAliases: ["changes"], description: "audit" },
    { name: "$figma:figma-generate-diagram" },
    { name: "$figma-a-a-a-a" },
    { name: "$alpha-alpha-alpha-alpha-alpha" }
  ]
  const names = (query: string) => filterSlashCommands(commands, query).map((item) => item.payload)
  expect(names("cr")).toEqual(["review"])
  expect(names("id")).toEqual(["review"])
  expect(names("chang")).toEqual(["review"])
  expect(names("audit")).toEqual([])
  expect(names("rvw")).toEqual([])
  expect(names("aaaaa")).toEqual(["$alpha-alpha-alpha-alpha-alpha"])
})

test.each(["/", "输入框 /命令", "正文 /rev", "/rev", "/unmatched"])(
  "Enter sends literal text with an open slash menu: %s",
  async (text) => {
    vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
    const submit = vi.fn(async () => {})
    render(<Composer session={session} onSubmit={submit} />)
    const input = await slash(text)
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(submit).toHaveBeenCalledWith([{ type: "text", text }]))
    expect(submit).toHaveBeenCalledTimes(1)
  }
)

test.each(["Please /rev", "帮我 /rev", "First line\n/rev"])(
  "slash completion replaces the query after prose: %s",
  async (text) => {
    vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
    const submit = vi.fn(async () => {})
    render(<Composer session={session} onSubmit={submit} />)
    const input = await slash(text)
    fireEvent.keyDown(input, { key: "Tab" })
    await waitFor(() =>
      expect(screen.getByRole("textbox")).toHaveValue(`${text.slice(0, text.lastIndexOf("/"))}/review `)
    )
    expect(submit).not.toHaveBeenCalled()
  }
)

test("a skill selected after prose keeps its real invocation when switching editors", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  const submit = vi.fn(async () => {})
  render(<Composer session={session} onSubmit={submit} />)
  const input = await slash("帮我 /dep")
  fireEvent.keyDown(input, { key: "ArrowDown" })
  fireEvent.keyDown(input, { key: "Enter" })
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("帮我 $deploy "))
  expect(screen.getByRole("textbox").querySelector("[data-inline-skill]")).toHaveTextContent("deploy")
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() => expect(submit).toHaveBeenCalledWith([{ type: "text", text: "帮我 $deploy" }]))
})

test.each(["https://example.com/rev", "src/rev", "/tmp/rev", "帮我/rev", "(/rev"])(
  "command completion requires the beginning of the draft or whitespace before the slash: %s",
  (text) => {
    render(<Composer session={session} />)
    const input = screen.getByRole("textbox") as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: text } })
    act(() => {
      input.focus()
      input.setSelectionRange(text.length, text.length)
      fireEvent.select(input)
    })
    expect(screen.queryByRole("listbox")).toBeNull()
  }
)

test.each([" ", "\t", "\n", "　", ",", "，", "。", "@", "/", "\\", "🙂"])(
  "typing %j after a command query closes the picker and preserves the draft",
  async (separator) => {
    vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
    render(<Composer session={session} />)
    const input = await slash("/rev")
    const value = "/rev" + separator
    fireEvent.change(input, { target: { value } })
    act(() => {
      input.setSelectionRange(value.length, value.length)
      fireEvent.select(input)
    })
    expect(screen.queryByRole("listbox")).toBeNull()
    expect(input).toHaveValue(value)
  }
)

test("sent skill and application projections share the editor's reference appearance", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({
    apps: [
      { id: "sites", runtimeName: "Sites", enabled: true, callable: true, iconUrl: "https://invalid.test/icon.png" }
    ]
  })
  const submit = vi.fn<NonNullable<ComposerProps["onSubmit"]>>(async () => {})
  const view = render(
    <Composer presentationHost={{ ...host, skillIcon: skillIconSrc }} session={session} onSubmit={submit} />
  )
  await open()
  fireEvent.click(screen.getByRole("option", { name: /deploy/ }))
  await waitFor(() => expect(screen.getByRole("textbox").querySelector("[data-inline-skill]")).not.toBeNull())
  await open()
  fireEvent.click(await screen.findByRole("option", { name: "Sites" }))
  const input = screen.getByRole("textbox")
  const skillClass = input.querySelector("[data-inline-skill]")!.className
  const appClass = input.querySelector("[data-inline-app]")!.className
  expect(input.querySelector("[data-inline-skill] img")).toHaveAttribute("src", skillIconSrc("deploy"))
  expect(input.querySelector("[data-inline-app] img")).toBeNull()
  expect(input.querySelectorAll("svg")).toHaveLength(1)
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() => expect(submit).toHaveBeenCalledOnce())
  const content = submit.mock.calls[0]![0]
  view.unmount()
  const sent = addPrompt(session, content, "sent")
  const timeline = render(
    <SessionTimeline
      session={sent}
      client={client}
      host={{
        ...host,
        skillIcon: skillIconSrc,
        Markdown: ({ text }) => (
          <CodexMarkdownRenderer text={text} host={{ theme: "light", copyLabel: "Copy", openLink: () => {} }} />
        )
      }}
    />
  )
  await waitFor(() => expect(timeline.container.querySelector("[data-skill-reference]")).not.toBeNull())
  expect(timeline.container.querySelector("[data-skill-reference] > span")!.className).toBe(skillClass)
  expect(timeline.container.querySelector("[data-app-reference] > span")!.className).toBe(appClass)
  expect(timeline.container.querySelectorAll("[data-app-reference]")).toHaveLength(1)
  expect(timeline.container.querySelector("[data-skill-reference] img")).toHaveAttribute("src", skillIconSrc("deploy"))
  expect(timeline.container.querySelector("[data-app-reference] img")).toBeNull()
  expect(timeline.container.querySelector("[data-user-message-bubble]")).not.toHaveTextContent("$deploy")
})

test.each(["button", "slash"])("%s menu uses the skill page's canonical icon mapping", async (entry) => {
  vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
  const names = [
    "openai-docs",
    "imagegen",
    "alwith-docs",
    "skill-creator",
    "skill-installer",
    "review-agent",
    "unknown",
    "vendor:imagegen"
  ]
  render(
    <Composer
      presentationHost={{ ...host, skillIcon: skillIconSrc }}
      session={{
        ...session,
        commands: names.map((name) => ({ type: "command" as const, name: `$${name}`, description: "" }))
      }}
    />
  )
  if (entry === "button") await open()
  else await slash()
  for (const name of names) {
    const row = screen.getByRole("option", { name })
    expect(row.querySelector("img")).toHaveAttribute("src", skillIconSrc(name))
    expect(row).not.toHaveTextContent(`$${name}`)
  }
  fireEvent.click(screen.getByRole("option", { name: "imagegen" }))
  await waitFor(() =>
    expect(screen.getByRole("textbox").querySelector("[data-inline-skill] img")).toHaveAttribute(
      "src",
      skillIconSrc("imagegen")
    )
  )
  expect(screen.getByRole("textbox")).toHaveValue("$imagegen ")
})

test("slash groups commands, skills and callable apps in keyboard order", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({
    apps: [
      { id: "sites", runtimeName: "Sites", enabled: true, callable: true },
      { id: "blocked", runtimeName: "Blocked", enabled: true, callable: false }
    ]
  })
  render(<Composer session={{ ...session, commands: session.commands.toReversed() }} />)
  const input = await slash()
  await screen.findByRole("option", { name: "Sites" })
  expect(screen.getByRole("group", { name: "命令" })).toContainElement(screen.getByRole("option", { name: /review/ }))
  expect(screen.getByRole("group", { name: "技能" })).toContainElement(screen.getByRole("option", { name: /deploy/ }))
  expect(screen.getByRole("group", { name: "应用" })).toContainElement(screen.getByRole("option", { name: "Sites" }))
  expect(screen.queryByRole("option", { name: "添加附件…" })).toBeNull()
  expect(screen.queryByText("Blocked")).toBeNull()
  fireEvent.keyDown(input, { key: "ArrowDown" })
  expect(screen.getByRole("option", { name: /review/ })).toHaveAttribute("aria-selected", "true")
  fireEvent.keyDown(input, { key: "ArrowDown" })
  expect(screen.getByRole("option", { name: /deploy/ })).toHaveAttribute("aria-selected", "true")
  fireEvent.keyDown(input, { key: "ArrowDown" })
  expect(screen.getByRole("option", { name: "Sites" })).toHaveAttribute("aria-selected", "true")
})

test("slash app selection removes the query and submits the native application reference", async () => {
  vi.spyOn(client, "installedApps").mockResolvedValue({
    apps: [{ id: "sites", runtimeName: "Sites", enabled: true, callable: true }]
  })
  const submit = vi.fn(async () => {})
  render(<Composer session={session} onSubmit={submit} />)
  const input = await slash("/Sit")
  expect(await screen.findByRole("option", { name: "Sites" })).toBeInTheDocument()
  expect(screen.queryByRole("option", { name: /review/ })).toBeNull()
  fireEvent.keyDown(input, { key: "Tab" })
  await waitFor(() => expect(drafts.get(session.id)?.apps).toMatchObject([{ id: "sites", name: "Sites" }]))
  expect(screen.getByRole("textbox")).toHaveValue(" ")
  expect(submit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "发送" }))
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith([
      { type: "resource_link", name: "Sites", uri: "app://sites" },
      { type: "text", text: "[$Sites](app://sites)" }
    ])
  )
})

test("a failed slash app catalog leaves commands usable", async () => {
  const error = new Error("offline")
  const catalog = vi.spyOn(client, "installedApps").mockRejectedValue(error)
  vi.spyOn(console, "error").mockImplementation(() => {})
  render(<Composer session={session} />)
  const input = await slash()
  expect(await screen.findByText("应用读取失败")).toBeInTheDocument()
  fireEvent.keyDown(input, { key: "Tab" })
  await waitFor(() => expect(screen.getByRole("textbox")).toHaveValue("/review "))
  expect(catalog).toHaveBeenCalledOnce()
})

test("a late app catalog cannot reopen a slash menu after typing ordinary text", async () => {
  let resolve!: (result: Awaited<ReturnType<typeof client.installedApps>>) => void
  vi.spyOn(client, "installedApps").mockImplementation(
    () =>
      new Promise((finish) => {
        resolve = finish
      })
  )
  render(<Composer session={session} />)
  const input = await slash()
  fireEvent.change(input, { target: { value: "keep" } })
  act(() => {
    input.setSelectionRange(4, 4)
    fireEvent.select(input)
  })
  await act(async () => resolve({ apps: [{ id: "sites", runtimeName: "Sites", enabled: true, callable: true }] }))
  expect(screen.queryByRole("listbox")).toBeNull()
  expect(input).toHaveValue("keep")
})

test.each(["button", "slash"])(
  "%s commands share the square-slash icon in menus, drafts and messages",
  async (entry) => {
    vi.spyOn(client, "installedApps").mockResolvedValue({ apps: [] })
    const submit = vi.fn<NonNullable<ComposerProps["onSubmit"]>>(async () => {})
    const view = render(<Composer session={session} onSubmit={submit} />)
    if (entry === "button") await open()
    else await slash("/rev")
    const row = screen.getByRole("option", { name: /review/ })
    expect(row.querySelector("svg")).toHaveClass("lucide-square-slash")
    fireEvent.click(row)
    await waitFor(() => expect(screen.getByRole("textbox").querySelector("[data-inline-command]")).not.toBeNull())
    const input = screen.getByRole("textbox")
    expect(input).toHaveValue("/review ")
    const token = input.querySelector("[data-inline-command]")!
    const appearance = token.className
    expect(token).toHaveTextContent("review")
    expect(token.querySelector("svg rect")).toHaveAttribute("rx", "2")
    expect(token.querySelector("svg line")).toHaveAttribute("x1", "9")
    expect(submit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "发送" }))
    await waitFor(() => expect(submit).toHaveBeenCalledWith([{ type: "text", text: "/review" }]))
    const content = submit.mock.calls[0]![0]
    view.unmount()
    const sent = addPrompt(session, content, "sent-command")
    const timeline = render(
      <SessionTimeline
        session={sent}
        client={client}
        host={{
          ...host,
          Markdown: ({ text }) => (
            <CodexMarkdownRenderer text={text} host={{ theme: "light", copyLabel: "Copy", openLink: () => {} }} />
          )
        }}
      />
    )
    await waitFor(() => expect(timeline.container.querySelector("[data-command-reference]")).not.toBeNull())
    const projection = timeline.container.querySelector("[data-command-reference] > span")!
    expect(projection.className).toBe(appearance)
    expect(projection.querySelector("svg")).toHaveClass("lucide-square-slash")
    expect(projection).toHaveTextContent("review")
  }
)

test("file completion shows the filename and keeps only one resource reference", async () => {
  const previous = client.state
  client.store.setState({
    agent: {
      protocolVersion: 2,
      info: { name: "file-search-test", version: "1" },
      capabilities: { _meta: { codex: { fuzzyFileSearch: true } } }
    }
  })
  const search = vi.spyOn(client, "fuzzyFileSearch").mockResolvedValue({
    files: [
      { root: "/tmp", path: "src/example.ts", file_name: "example.ts", match_type: "file", score: 1, indices: null },
      {
        root: "/tmp",
        path: "src/figma-figma-generate-diagram.ts",
        file_name: "figma-figma-generate-diagram.ts",
        match_type: "file",
        score: 1,
        indices: null
      }
    ]
  })
  const submit = vi.fn(async () => {})
  try {
    render(<Composer session={session} onSubmit={submit} />)
    const input = screen.getByRole("textbox") as HTMLTextAreaElement
    act(() => input.focus())
    fireEvent.change(input, { target: { value: "Read @aaaaa" } })
    act(() => {
      input.setSelectionRange(11, 11)
      fireEvent.select(input)
    })
    await waitFor(() => expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: "aaaaa" })))
    await screen.findByText("没有匹配的文件")
    expect(screen.queryByRole("option", { name: /diagram/ })).toBeNull()
    fireEvent.change(input, { target: { value: "Read @example" } })
    act(() => input.setSelectionRange(13, 13))
    const name = /example.ts.*src\/example.ts/
    await screen.findByRole("option", { name })
    for (const separator of ["，", "　", "/", "🙂"]) {
      const value = "Read @example" + separator
      fireEvent.change(input, { target: { value } })
      act(() => {
        input.setSelectionRange(value.length, value.length)
        fireEvent.select(input)
      })
      expect(screen.queryByRole("listbox")).toBeNull()
      expect(input).toHaveValue(value)
      fireEvent.change(input, { target: { value: "Read @example" } })
      act(() => {
        input.setSelectionRange(13, 13)
        fireEvent.select(input)
      })
      await screen.findByRole("option", { name })
    }
    const option = screen.getByRole("option", { name })
    expect(option.firstElementChild?.nextElementSibling).toHaveTextContent("example.ts")
    fireEvent.mouseDown(option)
    await waitFor(() => expect(input).toHaveValue("Read "))
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ query: "example" }))
    expect(drafts.get(session.id)?.mentions).toEqual(["/tmp/src/example.ts"])
    fireEvent.click(screen.getByRole("button", { name: "发送" }))
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith([
        { type: "resource_link", name: "example.ts", uri: "file:///tmp/src/example.ts" },
        { type: "text", text: "Read" }
      ])
    )
  } finally {
    act(() => client.store.setState(previous, true))
  }
})
