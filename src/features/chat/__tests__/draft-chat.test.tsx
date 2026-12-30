import { expect, mock, test, vi } from "bun:test"
import { ReadableStream, TransformStream, WritableStream } from "node:stream/web"

import { type ClientOptions, CodexClient, createSession, type Session } from "@alwith/module-chat/client"
import { drafts, importDraft } from "@alwith/module-chat/conversation"
import { createFakeAgent, FakeHubPort, projectContext } from "@alwith/module-chat/testing"
import * as core from "@tauri-apps/api/core"
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import { act, fireEvent, render as renderView, waitFor, within } from "@testing-library/react"
import { type ReactElement, StrictMode, useState } from "react"
import { toast } from "sonner"

import { commands } from "@/bindings"
import { ThemeProvider } from "@/components/theme-provider"
import { ChatWindow } from "@/features/chat-window/chat-window"
import { chatWindowTransparency } from "@/features/chat-window/transparency-preference"
import * as imageAvailability from "@/features/images/availability"
import * as imagePreferences from "@/features/images/preferences"
import * as terminals from "@/features/terminal/view-preferences"
import { must } from "@/lib/__tests__/must"
import * as chatWindow from "@/lib/chat-window"
import * as projectPicker from "@/lib/choose-folder"
import { client, useApp, useSession } from "@/lib/client"
import { DesktopCodexClient } from "@/lib/desktop-client"
import { initI18n } from "@/lib/i18n"
import type { Preferences } from "@/lib/preferences"
import { gatewayModelId, type ProviderSnapshot, providersPort, resolveSessionModel } from "@/lib/providers"
import { mockOf } from "@/test/mock-of"

import { ChatView } from "../chat-view"
import { navigationSoundStore } from "../codex/navigation-sound-store"
import { MainInputModeProvider } from "../composer/input-mode"
import * as inputModeConfig from "../composer/input-mode-config"
import { DRAFT_SESSION_ID, DraftChat } from "../draft-chat"
import { Composer } from "./timeline-host"

const actualApiCore = await vi.importActual<object>("@tauri-apps/api/core")
await mock.module("@tauri-apps/api/core", () => ({ ...actualApiCore }))
await vi.mock("../dialogs/chat-search", () => ({ ChatSearch: () => null }))

// ACP uses native Web Streams; jsdom supplies only the browser surface.
Object.assign(globalThis, { TransformStream, ReadableStream, WritableStream })
await initI18n("en")
// DraftChat reads U's theme through the conversation host, as under the application's ThemeProvider.
const render = (ui: ReactElement) => renderView(ui, { wrapper: ThemeProvider })
const authHelp = "Sign in to ChatGPT or configure a model provider in Settings."
const providers: ProviderSnapshot = {
  revision: 1,
  appliedRevision: 1,
  providers: {},
  customProviders: [],
  status: "applied",
  error: null
}

test("a restoring conversation accepts a follow-up draft before it can send", () => {
  const initial = client.state
  const session = { ...createSession("restoring-follow-up", "/tmp"), restoring: true }
  client.store.setState({ connection: "ready" })
  const chat = (restored: boolean) => (
    <ChatView
      session={{ ...session, restoring: !restored, attached: restored }}
      onNewChat={() => {}}
      onDeleted={() => {}}
    />
  )
  const view = render(chat(false))
  try {
    expect(view.getByRole("textbox")).toBeEnabled()
    fireEvent.change(view.getByRole("textbox"), { target: { value: "Follow-up draft" } })
    expect(view.getByRole("button", { name: "Send" })).toBeDisabled()

    view.rerender(chat(true))

    expect(view.getByRole("textbox")).toHaveValue("Follow-up draft")
    expect(view.getByRole("button", { name: "Send" })).toBeEnabled()
  } finally {
    view.unmount()
    client.store.setState(initial, true)
    drafts.delete(session.id)
  }
})

function environment(nativeWindow = false, resolveModel?: ClientOptions["resolveModel"], Client = CodexClient) {
  return Promise.try(() => {
    const fake = createFakeAgent()
    const port = new FakeHubPort(() => fake.app)
    const real = new Client(() => Promise.resolve(port), {
      agentId: "codex",
      launch: { engine: "codex" },
      resolveModel
    })
    real.store.setState({ projectContext: projectContext() })
    const previous = client.state
    client.store.setState(real.state)
    const unsubscribe = real.store.subscribe((state) => client.store.setState(state))
    const invokeHost = core.invoke
    const mocks = [
      vi.spyOn(client, "connect").mockImplementation(() => real.connect()),
      vi.spyOn(client, "refreshProjectContext").mockImplementation((...args) => real.refreshProjectContext(...args)),
      vi.spyOn(client, "session").mockImplementation((id) => real.session(id)),
      vi.spyOn(client, "prepareDraft").mockImplementation((...args) => real.prepareDraft(...args)),
      vi.spyOn(client, "newSession").mockImplementation((...args) => real.newSession(...args)),
      vi.spyOn(client, "delete").mockImplementation((...args) => real.delete(...args)),
      vi.spyOn(client, "discardDraft").mockImplementation((...args) => real.discardDraft(...args)),
      vi.spyOn(client, "setConfig").mockImplementation((...args) => real.setConfig(...args)),
      vi.spyOn(client, "prompt").mockImplementation((...args) => real.prompt(...args)),
      vi.spyOn(client, "respond").mockImplementation((...args) => real.respond(...args)),
      vi.spyOn(client, "loadHistoryNavigation").mockImplementation((...args) => real.loadHistoryNavigation(...args)),
      vi.spyOn(core, "invoke").mockImplementation(async <T,>(command: string, args?: core.InvokeArgs): Promise<T> => {
        let result: unknown
        if (command === "enterprise_catalog") result = null
        else if (command === "draft_directory")
          result = (args as { cwd: string | null }).cwd ?? "/Users/mac/Documents/ALwith"
        else if (command === "plugin:alwith-chat|providers_apply" || command === "plugin:alwith-chat|providers_read")
          result = providers
        else if (command === "plugin:alwith-installed-apps|read_apps_info") result = []
        else if (nativeWindow) return invokeHost<T>(command, args)
        else throw new Error(`Unexpected host command: ${command}`)
        return result as T
      })
    ]
    return {
      real,
      fake,
      port,
      restore: () => {
        unsubscribe()
        for (const mock of mocks) mock.mockRestore()
        real.disconnect()
        client.store.setState(previous, true)
        drafts.clear()
      }
    }
  })
}

const windowPreferences: Preferences = {
  sidebarPinned: false,
  lastProjectDirectory: "/tmp/window-original",
  language: "en",
  modelSelections: { main: null, chat: null },
  navigationSoundMode: "none",
  navigationInstrument: "acoustic_grand_piano",
  chatFontFamily: "system",
  chatFontSize: 14,
  externalEditor: null
}

async function windowEnvironment(visible = false) {
  const sound = navigationSoundStore.getState()
  navigationSoundStore.setState({ soundMode: "none" })
  mockWindows("chat")
  let hidden = !visible
  let restored: chatWindow.ChatTransfer | null = null
  const requestSurface = chatWindow.requestChatSurface
  mockIPC(
    (command) => {
      if (command === "plugin:log|log") return
      if (command === "plugin:window|is_focused" || command === "plugin:window|is_minimized") return false
      if (command === "plugin:window|is_visible") return !hidden
      // The floating window's rounded backdrop follows the display scale.
      if (command === "plugin:window|scale_factor") return 1
      if (command === "set_chat_window_backdrop") return
      if (command === "plugin:window|hide") {
        hidden = true
        return
      }
      if (command === "present_chat_window") {
        hidden = false
        return
      }
      throw new Error(`Unexpected window command: ${command}`)
    },
    { shouldMockEvents: true }
  )
  const env = await environment(true)
  type SurfaceHandler = Parameters<typeof chatWindow.serveChatSurface>[0]
  let surface: SurfaceHandler | null = null
  const mocks = [
    vi.spyOn(chatWindow, "serveChatSurface").mockImplementation((handler) => {
      surface = handler
      return Promise.resolve(() => {
        surface = null
      })
    }),
    vi.spyOn(chatWindow, "requestChatSurface").mockImplementation((target, action) => {
      if (target === "main" && action.type === "restore") return Promise.resolve(restored)
      return requestSurface(target, action)
    }),
    vi.spyOn(chatWindow, "announceChatReady").mockResolvedValue(),
    vi.spyOn(chatWindow, "publishChatWindowSurface").mockResolvedValue(),
    vi.spyOn(projectPicker, "chooseFolder").mockResolvedValue("/tmp/window-replacement"),
    vi.spyOn(client, "open").mockImplementation(async (id, cwd) => {
      if (env.fake.deleted.has(id)) throw new Error("Cannot resume a deleted session")
      await env.real.open(id, cwd, "chat")
    })
  ]
  return {
    ...env,
    restoreSurface(value: chatWindow.ChatTransfer): void {
      restored = value
    },
    get hidden() {
      return hidden
    },
    async present(sessionId?: string): Promise<void> {
      await must(surface, "window handler")({ type: "present", sessionId })
    },
    async startNewChat(sessionId: string): Promise<void> {
      await must(surface, "window handler")({ type: "present", newChatFor: sessionId })
    },
    async release(id: string): Promise<chatWindow.ChatTransfer | null> {
      return await must(surface, "window handler")({ type: "release", sessionId: id })
    },
    ready: (): boolean => surface !== null,
    restore: (): void => {
      for (const mock of mocks) mock.mockRestore()
      env.restore()
      navigationSoundStore.setState(sound)
      clearMocks()
    }
  }
}

test("a floating default-project draft transfers its session directory and unsent input", async () => {
  const env = await windowEnvironment(true)
  const view = render(<ChatWindow preferences={{ ...windowPreferences, lastProjectDirectory: null }} />)
  try {
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const id = must(Object.keys(env.real.state.draftSessions)[0], "default-project floating draft")
    await waitFor(() => expect(view.getByRole("textbox")).toBeEnabled())
    await act(() =>
      Promise.try(() => fireEvent.change(view.getByRole("textbox"), { target: { value: "keep my input" } }))
    )
    let transfer: chatWindow.ChatTransfer | null = null
    await act(async () => {
      transfer = await env.release(id)
    })
    expect(transfer).toMatchObject({
      sessionId: id,
      cwd: env.real.session(id).cwd,
      draft: { text: "keep my input" }
    })
    expect(transfer).toHaveProperty("cwd", projectContext().chatDirectory)
    expect(env.hidden).toBe(true)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("floating restoration uses the session directory when the surface has no selected project", async () => {
  const env = await windowEnvironment(true)
  await env.real.connect()
  const id = await env.real.newSession(projectContext().chatDirectory, null, "chat")
  env.real.store.setState((state) => ({
    sessions: { ...state.sessions, [id]: { ...env.real.session(id), attached: false } }
  }))
  env.restoreSurface({ sessionId: id, cwd: null, draft: null })
  const view = render(<ChatWindow preferences={{ ...windowPreferences, lastProjectDirectory: null }} />)
  try {
    await waitFor(() => expect(mockOf(client, "open")).toHaveBeenCalledWith(id, projectContext().chatDirectory))
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => env.present())
    expect(env.hidden).toBe(false)
    expect(view.queryByText("A chat session must have a working directory")).toBeNull()
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("floating draft changes protect input while pending forms stay interactive", async () => {
  const env = await windowEnvironment(true)
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const view = render(<ChatWindow preferences={windowPreferences} />)
  let answer: Promise<unknown> | undefined
  let changing: Promise<void> | undefined
  try {
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const id = must(Object.keys(env.real.state.draftSessions)[0], "the floating draft")
    mockOf(client, "discardDraft").mockImplementation(async (owner) => {
      await pending
      await env.real.discardDraft(owner)
    })
    act(() => {
      changing = env.startNewChat(id)
    })
    await waitFor(() => expect((view.getByRole("textbox") as HTMLInputElement).disabled).toBe(true))
    expect(view.getByRole("main")).not.toHaveAttribute("inert")
    expect((view.getByRole("textbox") as HTMLInputElement).disabled).toBe(true)
    expect(view.getByRole("button", { name: "More actions" })).toBeEnabled()
    answer = env.fake.requestForm({
      sessionId: id,
      mode: "form",
      message: "Respond during the draft change",
      requestedSchema: {
        type: "object",
        properties: { choice: { type: "string", enum: ["Alpha", "Beta"] } },
        required: ["choice"]
      }
    })
    await view.findByRole("dialog")
    expect(view.getByRole("dialog").closest("[inert]")).toBeNull()
    fireEvent.click(view.getByRole("radio", { name: "Beta" }))
    fireEvent.click(view.getByRole("button", { name: "Submit" }))
    expect(await answer).toMatchObject({ action: "accept", content: { choice: "Beta" } })
    await act(() => Promise.try(release))
    await changing
    await waitFor(() => expect((view.getByRole("textbox") as HTMLInputElement).disabled).toBe(false))
  } finally {
    release()
    await changing?.catch(() => undefined)
    for (const action of env.real.state.actions) env.real.respond(action.id, { action: "cancel" })
    await answer?.catch(() => undefined)
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("floating project replacement does not report a disconnected session before its reply arrives", async () => {
  const env = await windowEnvironment(true)
  let release!: () => void
  const reply = new Promise<void>((resolve) => {
    release = resolve
  })
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const original = must(Object.keys(env.real.state.draftSessions)[0], "the original floating draft")
    await waitFor(() => expect(chatWindow.publishChatWindowSurface).toHaveBeenCalledWith(original, true))
    const model = view.getByTestId("model-trigger")
    const modelLabel = model.textContent
    const editor = view.getByRole("textbox")
    fireEvent.change(view.getByRole("textbox"), { target: { value: "Keep this question" } })
    mockOf(client, "prepareDraft").mockImplementation(async (...args) => {
      const replacement = await env.real.prepareDraft(...args)
      // The owner publishes the replacement before the floating request receives its reply.
      await reply
      return replacement
    })
    fireEvent.click(view.getByRole("button", { name: "More actions" }))
    fireEvent.click(await view.findByRole("menuitem", { name: "New project" }))
    await waitFor(() => expect(env.real.state.sessions[original]).toBeUndefined())
    const replacement = must(Object.keys(env.real.state.draftSessions)[0], "the replacement floating draft")
    expect(replacement).not.toBe(original)
    expect(env.real.session(replacement).cwd).toBe("/tmp/window-replacement")
    expect(view.queryByRole("button", { name: "Reconnect" })).toBeNull()
    expect(view.getByTestId("model-trigger")).toBe(model)
    expect(model).toHaveTextContent(modelLabel)
    expect(model).toBeDisabled()
    expect(view.getByRole("textbox")).toBe(editor)
    expect(view.getByRole("textbox")).toHaveValue("Keep this question")
    for (const connection of ["disconnected", "failed"] as const) {
      act(() => env.real.store.setState({ connection }))
      expect(view.getByRole("button", { name: "Reconnect" })).toBeVisible()
      act(() => env.real.store.setState({ connection: "ready" }))
      expect(view.queryByRole("button", { name: "Reconnect" })).toBeNull()
    }
    await act(() => Promise.try(release))
    await waitFor(() => expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(replacement, true))
    expect(view.getByTestId("model-trigger")).toBe(model)
    expect(view.getByRole("textbox")).toBe(editor)
    expect(view.queryByRole("button", { name: "Reconnect" })).toBeNull()
    expect(view.getByRole("textbox")).toHaveValue("Keep this question")
    await act(() => env.real.stopSession(replacement))
    expect(view.getByRole("button", { name: "Reconnect" })).toBeVisible()
  } finally {
    release()
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test.each([
  ["creating", "b"],
  ["reply", "b"],
  ["creating", null],
  ["reply", null]
] as const)(
  "new chat during a floating project switch preserves the selection (%s, %s)",
  async (phase, targetProject) => {
    const env = await windowEnvironment(true)
    const context = projectContext()
    context.projects = ["a", "b"].map((id) => ({
      id,
      name: `Project ${id.toUpperCase()}`,
      roots: [{ path: `/tmp/project-${id}` }],
      metadata: {},
      createdAt: 0,
      updatedAt: 0,
      recencyAt: null
    }))
    await env.real.connect()
    env.real.store.setState({ projectContext: context })
    mockOf(client, "refreshProjectContext").mockResolvedValue(context)
    env.restoreSurface({ sessionId: null, cwd: "/tmp/project-a", projectId: "a", draft: null })
    const pending = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const disconnect = vi.spyOn(client, "disconnect")
    const view = render(<ChatWindow preferences={windowPreferences} />)
    try {
      await waitFor(() => expect(Object.values(env.real.state.draftProjectIds)).toEqual(["a"]))
      await act(() =>
        Promise.resolve(
          env.real.store.setState({
            sessionListLoaded: true,
            sessionList: ["a", "b", null].map((projectId) => ({
              sessionId: `history-${projectId}`,
              cwd: projectId === null ? context.chatDirectory : `/tmp/project-${projectId}`,
              projectId,
              title: `${projectId?.toUpperCase() ?? "Quick"} history`,
              updatedAt: null,
              archived: false
            }))
          })
        )
      )
      disconnect.mockClear()
      if (phase === "creating") {
        env.fake.newSessionDelay.current = async () => {
          entered.resolve()
          await pending.promise
        }
      } else {
        mockOf(client, "prepareDraft").mockImplementation(async (...args) => {
          const id = await env.real.prepareDraft(...args)
          entered.resolve()
          await pending.promise
          return id
        })
      }
      if (targetProject === null) {
        fireEvent.click(view.getByRole("button", { name: "Work outside a project" }))
      } else {
        fireEvent.click(view.getByRole("button", { name: "Project A" }))
        fireEvent.click(await view.findByRole("menuitemradio", { name: "Project B" }))
      }
      await entered.promise
      expect(disconnect).not.toHaveBeenCalled()
      const header = within(must(view.container.querySelector("header"), "floating header"))
      fireEvent.click(header.getByRole("button", { name: targetProject === null ? "Quick chats" : "project-b" }))
      expect(
        await view.findByRole("button", { name: targetProject === null ? "Quick history" : "B history" })
      ).toBeVisible()
      expect(view.queryByRole("button", { name: "A history" })).toBeNull()
      fireEvent.click(await view.findByRole("button", { name: "New chat" }))
      await act(() => Promise.resolve(pending.resolve()))
      await waitFor(() => expect(env.fake.opened.length).toBeGreaterThanOrEqual(3))
      await waitFor(() =>
        expect(view.container.querySelector(".chat-project-picker")).toHaveAttribute("aria-busy", "false")
      )
      await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
      const id = Object.keys(env.real.state.draftSessions)[0]
      expect(env.real.session(id).cwd).toBe(targetProject === null ? context.chatDirectory : "/tmp/project-b")
      expect(env.real.state.draftProjectIds[id]).toBe(targetProject)
      expect(env.fake.opened.at(-1)?.meta).toMatchObject({ codex: { projectId: targetProject } })
      expect(disconnect).not.toHaveBeenCalled()
      expect(chatWindow.serveChatSurface).toHaveBeenCalledTimes(1)
    } finally {
      pending.resolve()
      await act(() => Promise.resolve(view.unmount()))
      disconnect.mockRestore()
      env.restore()
    }
  }
)

test("a pending floating folder picker does not lock input or replace a newer chat", async () => {
  const env = await windowEnvironment(true)
  let choose!: (directory: string) => void
  mockOf(projectPicker, "chooseFolder").mockImplementation(
    () =>
      new Promise((resolve) => {
        choose = resolve
      })
  )
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const original = must(Object.keys(env.real.state.draftSessions)[0], "the original floating draft")
    fireEvent.click(view.getByRole("button", { name: "More actions" }))
    fireEvent.click(await view.findByRole("menuitem", { name: "New project" }))
    await waitFor(() => expect(choose).toBeDefined())
    expect(view.getByRole("main")).not.toHaveAttribute("inert")
    expect(view.getByRole("main")).not.toHaveAttribute("aria-busy")
    expect(view.getByRole("textbox")).toBeEnabled()
    fireEvent.change(view.getByRole("textbox"), { target: { value: "Still editable" } })
    expect(view.getByRole("textbox")).toHaveValue("Still editable")
    await act(() => env.startNewChat(original))
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)[0]).not.toBe(original))
    const replacement = must(Object.keys(env.real.state.draftSessions)[0], "the replacement draft")
    await act(() => Promise.try(() => choose("/tmp/stale-directory")))
    expect(env.real.session(replacement).cwd).toBe<unknown>(windowPreferences.lastProjectDirectory)
    expect(Object.keys(env.real.state.draftSessions)).toEqual([replacement])
  } finally {
    choose?.("/tmp/stale-directory")
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("floating presentation waits for the latest native backdrop before showing", async () => {
  const env = await windowEnvironment()
  const initial = chatWindowTransparency.getState()
  const glass = Promise.withResolvers<null>()
  const clear = Promise.withResolvers<null>()
  const backdrop = vi
    .spyOn(commands, "setChatWindowBackdrop")
    .mockReturnValueOnce(glass.promise)
    .mockReturnValueOnce(clear.promise)
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await waitFor(() => expect(backdrop).toHaveBeenCalledWith(expect.any(Number)))
    act(() => {
      chatWindowTransparency.setState({ transparent: false })
    })
    expect(backdrop).toHaveBeenCalledTimes(1)
    await act(async () => {
      const presenting = env.present()
      glass.resolve(null)
      await waitFor(() => expect(backdrop).toHaveBeenLastCalledWith(null))
      expect(env.hidden).toBe(true)
      clear.resolve(null)
      await presenting
    })
    expect(env.hidden).toBe(false)
    expect(backdrop).toHaveBeenCalledTimes(2)
  } finally {
    glass.resolve(null)
    clear.resolve(null)
    await act(() => Promise.try(() => view.unmount()))
    backdrop.mockRestore()
    chatWindowTransparency.setState(initial)
    env.restore()
  }
})

test("floating presentation finishes before history restoration completes", async () => {
  const env = await windowEnvironment(true)
  await env.real.connect()
  const id = await env.real.newSession("/tmp/restoring-floating", null, "chat")
  let release!: () => void
  const restoration = new Promise<void>((resolve) => {
    release = resolve
  })
  mockOf(client, "open").mockImplementation(async (id, cwd) => {
    await env.real.open(id, cwd, "chat")
    await restoration
  })
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => env.present(id))
    expect(mockOf(client, "open")).toHaveBeenCalledWith(id, "/tmp/restoring-floating")
    expect(view.getByRole("main")).not.toHaveAttribute("inert")
    expect(view.getByRole("main")).not.toHaveAttribute("aria-busy")
    expect(chatWindow.publishChatWindowSurface).toHaveBeenCalledWith(id, true)
  } finally {
    release()
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("confirmed sidebar creation replaces only its explicit floating conversation with a draft", async () => {
  const env = await windowEnvironment(true)
  await env.real.connect()
  const original = await env.real.newSession("/tmp/floating-confirm", null, "chat")
  const main = await env.real.newSession("/tmp/main-preserved", null, "main")
  env.restoreSurface({ sessionId: original, cwd: "/tmp/floating-confirm", draft: null })
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    await act(() => env.startNewChat(original))
    await waitFor(() => expect(Object.values(env.real.state.draftSessions)).toEqual(["chat"]))
    const draft = must(Object.keys(env.real.state.draftSessions)[0], "new floating draft")
    expect(draft).not.toBe(original)
    expect(env.real.session(draft).cwd).toBe("/tmp/floating-confirm")
    expect(env.real.state.sessions[original]).toBeDefined()
    expect(env.real.state.sessionWindows[main]).toBe("main")
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(draft, true)
    await act(async () => {
      await expect(env.startNewChat(original)).rejects.toThrow("The chat window conversation changed")
    })
    expect(Object.keys(env.real.state.draftSessions)).toEqual([draft])
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("reopening a floating window replaces a stopped unsent draft without resuming its retired id", async () => {
  const env = await windowEnvironment(true)
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const id = must(Object.keys(env.real.state.draftSessions)[0], "floating draft")
    await waitFor(() => expect(chatWindow.publishChatWindowSurface).toHaveBeenCalledWith(id, true))
    await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "Escape" })))
    await waitFor(() => expect(env.hidden).toBe(true))
    await act(() => env.real.stopSession(id))
    expect(env.real.state.sessions[id]).toBeUndefined()
    expect(env.real.state.sessionWindows[id]).toBeUndefined()
    mockOf(client, "open").mockRejectedValue(new Error(`session/resume: thread not loaded: ${id}`))
    await act(() => env.present())
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const replacement = must(Object.keys(env.real.state.draftSessions)[0], "replacement draft")
    expect(replacement).not.toBe(id)
    expect(mockOf(client, "open")).not.toHaveBeenCalled()
    expect(view.getByRole("textbox")).toBeEnabled()
    expect(view.queryByText(/thread not loaded/)).toBeNull()
    expect(chatWindow.publishChatWindowSurface).toHaveBeenCalledWith(replacement, true)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("reopening a stopped floating conversation reconnects the same saved session", async () => {
  const env = await windowEnvironment(true)
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const id = must(Object.keys(env.real.state.draftSessions)[0], "floating draft")
    await act(() => env.real.prompt(id, [{ type: "text", text: "Retain this conversation" }]))
    await waitFor(() => expect(env.real.session(id).state).toBe("idle"))
    await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "Escape" })))
    await waitFor(() => expect(env.hidden).toBe(true))
    await act(() => env.real.stopSession(id))
    expect(env.real.session(id).attached).toBe(false)
    await act(() => env.present())
    await waitFor(() => expect(env.real.session(id).attached).toBe(true))
    expect(mockOf(client, "open")).toHaveBeenCalledExactlyOnceWith(id, windowPreferences.lastProjectDirectory)
    expect(Object.keys(env.real.state.draftSessions)).toHaveLength(0)
    expect(view.getByRole("textbox")).toBeEnabled()
    expect(env.real.session(id).items.some((item) => item.kind === "user")).toBe(true)
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(id, true)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("a visible floating webview restores its conversation after Reload without another present", async () => {
  const env = await windowEnvironment(true)
  await env.real.connect()
  const id = await env.real.newSession("/tmp/reloaded-project", null, "chat")
  env.restoreSurface({ sessionId: id, cwd: "/tmp/reloaded-project", draft: null })
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    expect(chatWindow.requestChatSurface).toHaveBeenCalledWith("main", { type: "restore" })
    expect(chatWindow.publishChatWindowSurface).toHaveBeenCalledWith(id, true)
    expect(client.state.sessionWindows[id]).toBe("chat")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("a visible floating reload offers retry when restoration fails and mounts after recovery", async () => {
  const env = await windowEnvironment(true)
  mockOf(chatWindow, "requestChatSurface").mockRejectedValueOnce(new Error("Main host is restarting"))
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    const retry = await view.findByRole("button", { name: "Reconnect" })
    expect(view.getByRole("status")).toHaveTextContent("Main host is restarting")
    await act(() => Promise.try(() => fireEvent.click(retry)))
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    expect(view.queryByRole("status")).toBeNull()
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("floating project menus switch from a draft to another conversation and exclude the displayed session", async () => {
  const env = await windowEnvironment()
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={windowPreferences} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => client.connect())
    let existing = ""
    await act(async () => {
      existing = await env.real.newSession("/tmp/window-original", null, "chat")
    })
    await act(() => env.present())
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const draft = must(Object.keys(env.real.state.draftSessions)[0], "the floating draft")
    await act(() => {
      env.real.store.setState({
        sessionListLoaded: true,
        projectContext: projectContext(),
        sessionList: [
          { sessionId: draft, cwd: "/tmp/window-original", title: "Current draft", updatedAt: null, archived: false },
          {
            sessionId: existing,
            cwd: "/tmp/window-original",
            title: "Other conversation",
            updatedAt: null,
            archived: false
          }
        ]
      })
      return Promise.resolve()
    })
    const header = within(must(view.container.querySelector("header"), "the floating window header"))
    await act(() => Promise.resolve(fireEvent.click(header.getByRole("button", { name: "window-original" }))))
    expect(view.queryByRole("button", { name: "Current draft" })).toBeNull()
    expect(view.getByText("1 chat")).toBeVisible()
    await act(() => Promise.resolve(fireEvent.click(view.getByRole("button", { name: "Other conversation" }))))
    await waitFor(() => expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(existing, true))
    expect(env.real.state.draftSessions[draft]).toBeUndefined()
    expect(env.real.state.sessionWindows[existing]).toBe("chat")
    await act(() => Promise.resolve(fireEvent.click(header.getByRole("button", { name: "window-original" }))))
    expect(view.queryByRole("button", { name: "Other conversation" })).toBeNull()
  } finally {
    await act(() => Promise.resolve(view.unmount()))
    env.restore()
  }
})

test.each([
  ["/private/var/folders/example/T/project", "/private/var/folders/example/T/project"],
  ["/Users/mac/Documents/Codex/project", "/Users/mac/Documents/ALwith"],
  ["/work/project", "/work/project"]
])("floating new chat from %s prepares in %s", async (cwd, expected) => {
  const env = await windowEnvironment()
  const discard = vi.spyOn(client, "discardDraft").mockImplementation((owner) => env.real.discardDraft(owner))
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={{ ...windowPreferences, lastProjectDirectory: cwd }} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => env.present())
    await waitFor(() => expect(Object.keys(env.real.state.draftSessions)).toHaveLength(1))
    const previous = must(Object.keys(env.real.state.draftSessions)[0], "the first draft session")
    await act(() => {
      return Promise.try(() => {
        fireEvent.input(view.getByRole("textbox"), { target: { value: "First message" } })
        fireEvent.keyUp(view.getByRole("textbox"), { key: "e" })
      })
    })
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
    await waitFor(() => expect(env.real.state.draftSessions[previous]).toBeUndefined())
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "More actions" }))))
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitem", { name: "New chat" }))))
    await waitFor(() => {
      const id = must(Object.keys(env.real.state.draftSessions)[0], "the new draft session")
      expect(id).not.toBe(previous)
      expect(env.real.session(id).cwd).toBe(expected)
    })
    expect(discard).toHaveBeenCalledWith("chat")
    expect(env.real.session(previous).cwd).toBe(cwd)
    expect(env.real.session(previous).items.some((item) => item.kind === "user")).toBe(true)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    discard.mockRestore()
    env.restore()
  }
})

test("a hidden floating window reopens the replacement draft with its unsent input", async () => {
  const env = await windowEnvironment()
  importDraft(DRAFT_SESSION_ID, { text: "keep this draft", mentions: [], attachments: [], modelId: null })
  let release: (() => void) | undefined
  env.fake.newSessionDelay.current = (cwd) =>
    cwd === "/tmp/window-replacement"
      ? new Promise((resolve) => {
          release = resolve
        })
      : Promise.resolve()
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={windowPreferences} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    expect(env.fake.modelHints.size).toBe(0)
    await act(() => env.present())
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    const original = must(Object.keys(env.real.state.draftSessions)[0], "original draft")
    await act(async () => {
      await expect(env.present("a-different-session")).rejects.toThrow("conversation changed")
    })
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("keep this draft")
    await act(() => env.present(original))
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(original, true)
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "More actions" }))))
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitem", { name: "New project" }))))
    await waitFor(() => expect(release).toBeDefined())
    // Escape belongs to the menu until its exit transition removes it.
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
    await act(() => Promise.try(() => fireEvent.keyDown(window, { key: "Escape" })))
    expect(env.hidden).toBe(true)
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(original, false)
    await act(() => Promise.try(() => must(release, "pending replacement")()))
    await waitFor(() => expect(env.fake.deleted.has(original)).toBe(true))
    await act(() => env.present())
    expect(env.hidden).toBe(false)
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("keep this draft")
    expect(
      within(must(view.container.querySelector("header"), "the floating window header")).getByRole("button", {
        name: "window-replacement"
      })
    ).toBeVisible()
    const replacement = must(Object.keys(env.real.state.draftSessions)[0], "replacement draft")
    let transfer: chatWindow.ChatTransfer | null = null
    await act(async () => {
      transfer = await env.release(replacement)
    })
    expect(transfer).toMatchObject({ sessionId: replacement, cwd: "/tmp/window-replacement" })
    expect(env.hidden).toBe(true)
    expect(view.queryByRole("textbox")).toBeNull()
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(null, false)
    expect(env.fake.modelHints.size).toBe(2)
  } finally {
    release?.()
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("a first message sent outside the composer opens the conversation and preserves unsent input", async () => {
  const env = await windowEnvironment()
  importDraft(DRAFT_SESSION_ID, { text: "my unsent input", mentions: [], attachments: [], modelId: null })
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={windowPreferences} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => env.present())
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    const id = must(Object.keys(env.real.state.draftSessions)[0], "draft")
    await act(() => env.real.prompt(id, [{ type: "text", text: "Message from extension" }]))
    await waitFor(() => expect(view.getByText("Message from extension")).toBeTruthy())
    expect(env.real.state.draftSessions[id]).toBeUndefined()
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("my unsent input")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("the two project actions have distinct tooltips and preserve the selected folder name", async () => {
  const env = await environment()
  const view = render(
    <DraftChat
      owner="main"
      cwd="/tmp/Design"
      onCwdChange={() => {}}
      onCreated={() => {}}
      onSendingChange={() => {}}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  try {
    const picker = within(must(view.container.querySelector<HTMLElement>(".chat-project-picker"), "project picker"))
    for (const [name, hint] of [
      ["Design", "Change project for this chat"],
      ["Work outside a project", "Work outside a project"]
    ] as const) {
      const button = picker.getByRole("button", { name })
      await waitFor(() => expect(button).toBeEnabled())
      expect(button).not.toHaveAttribute("title")
      await act(() => Promise.resolve(button.focus()))
      expect(await view.findByText(hint)).toHaveAttribute("data-slot", "tooltip-content")
      await act(() => Promise.resolve(button.blur()))
    }
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test.each(["success", "failure", "unmount", "directory-change"] as const)(
  "preparation blocks submission through %s without losing or misrouting input",
  async (outcome) => {
    const { fake, real, restore } = await environment()
    let release: (() => void) | undefined
    fake.newSessionDelay.current = (cwd) =>
      cwd === "/tmp/slow-start"
        ? new Promise<void>((resolve, reject) => {
            release = () => (outcome === "failure" ? reject(new Error("Preparation failed")) : resolve())
          })
        : Promise.resolve()
    const prompt = vi.spyOn(client, "prompt")
    const props = {
      owner: "main" as const,
      onCwdChange: () => {},
      onCreated: () => {},
      onSendingChange: () => {},
      onNewChat: () => {},
      providerSnapshot: providers
    }
    const view = render(<DraftChat {...props} cwd="/tmp/slow-start" />)
    try {
      await waitFor(() => expect(release).toBeDefined())
      const input = view.getByRole("textbox") as HTMLTextAreaElement
      expect(input.disabled).toBe(false)
      await act(() => {
        return Promise.try(() => {
          fireEvent.focusIn(input)
          fireEvent.input(input, { target: { value: "send after preparation" } })
          fireEvent.keyUp(input, { key: "n" })
        })
      })
      expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
      expect(view.getByRole("button", { name: "Send" }).getAttribute("aria-busy")).toBe("true")
      expect(view.getByRole("button", { name: "Send" }).querySelector(".animate-spin")).not.toBeNull()
      await act(() => {
        return Promise.try(() => {
          fireEvent.click(view.getByRole("button", { name: "Send" }))
          fireEvent.keyDown(input, { key: "Enter", code: "Enter" })
          fireEvent.submit(must(input.form, "composer form"))
        })
      })
      expect(prompt).not.toHaveBeenCalled()
      expect(input.value).toBe("send after preparation")
      expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
      if (outcome === "unmount") await act(() => Promise.try(() => view.unmount()))
      if (outcome === "directory-change") view.rerender(<DraftChat {...props} cwd="/tmp/other-project" />)
      await act(() => Promise.try(() => must(release, "initial preparation")()))
      if (outcome === "success") {
        await waitFor(() => expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false))
        expect(view.getByRole("button", { name: "Send" }).getAttribute("aria-busy")).toBe("false")
        expect(view.getByRole("button", { name: "Send" }).querySelector(".animate-spin")).toBeNull()
        expect(prompt).not.toHaveBeenCalled()
        expect(input.value).toBe("send after preparation")
        await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
        await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
        const id = must(prompt.mock.calls[0], "sent prompt")[0]
        expect(id).not.toBe(DRAFT_SESSION_ID)
        expect(real.session(id).cwd).toBe("/tmp/slow-start")
        expect(real.session(id).items.some((item) => item.kind === "user")).toBe(true)
        await waitFor(() => expect(input.value).toBe(""))
        expect(view.getByRole("textbox")).toBe(input)
      } else {
        if (outcome === "failure") {
          await waitFor(() => expect(view.getByRole("status")).toHaveTextContent("Internal error"))
          expect(view.getByRole("status").textContent).toContain("Internal error")
        }
        if (outcome === "directory-change")
          await waitFor(() => expect(view.getByRole("button", { name: "other-project" })).toBeTruthy())
        expect(prompt).not.toHaveBeenCalled()
        if (outcome !== "unmount") {
          expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("send after preparation")
          await waitFor(() =>
            expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(outcome === "failure")
          )
          expect(view.getByRole("button", { name: "Send" }).getAttribute("aria-busy")).toBe("false")
        }
      }
    } finally {
      release?.()
      await act(() => Promise.try(() => view.unmount()))
      restore()
    }
  }
)

test.each(["main", "chat"] as const)("%s first send shows its message before acceptance", async (owner) => {
  const env = await environment()
  let release!: () => void
  const receipt = new Promise<void>((resolve) => {
    release = resolve
  })
  mockOf(client, "prompt").mockImplementation(async (...args) => {
    const sent = await env.real.prompt(...args)
    await receipt
    return sent
  })
  const sending = vi.fn()
  const view = render(
    <DraftChat
      owner={owner}
      cwd="/tmp/immediate-first-send"
      onCwdChange={() => {}}
      onCreated={() => {}}
      onSendingChange={sending}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  try {
    const input = view.getByRole("textbox")
    fireEvent.change(input, { target: { value: "Show this message immediately" } })
    await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
    fireEvent.click(view.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(view.getByText("Show this message immediately")).toBeVisible())
    expect(sending.mock.calls.map(([, pending]: unknown[]) => pending)).toEqual([true])
    expect(view.getByRole("textbox")).toBe(input)
    expect(input).toHaveValue("")
    expect(input.closest("[inert]")).toBeNull()
    fireEvent.change(input, { target: { value: "Keep typing while acceptance is pending" } })
    expect(input).toHaveValue("Keep typing while acceptance is pending")
    await act(() => Promise.try(release))
    await waitFor(() => expect(sending.mock.calls.map(([, pending]: unknown[]) => pending)).toEqual([true, false]))
    expect(input).toHaveValue("Keep typing while acceptance is pending")
  } finally {
    release()
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test.each(["ready", "pending", "failure", "chat"] as const)(
  "the first send uses the selected draft and previews its reference while image preparation is pending (%s)",
  async (outcome) => {
    const env = await environment()
    const binding = Promise.withResolvers<void>()
    const receipt = Promise.withResolvers<void>()
    const availability = vi.spyOn(imageAvailability, "useImageAvailability").mockReturnValue({
      available: true,
      chatgptConnected: true,
      seedreamConfigured: false,
      minimaxConfigured: false,
      canGenerate: true,
      checking: false,
      error: null,
      retry: vi.fn()
    })
    const preferences = vi.spyOn(imagePreferences, "useImagePreferenceSync").mockImplementation(() => {})
    const saveMode = vi.spyOn(inputModeConfig, "saveSessionInputMode").mockResolvedValue(undefined)
    const transferTerminals = vi.spyOn(terminals, "adoptConversationTerminals").mockResolvedValue(undefined)
    const open = vi.spyOn(client, "open").mockImplementation((...args) => env.real.open(...args))
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ close: vi.fn() }))
    const prepare = mockOf(client, "newSession").mockImplementation(async (...args) => {
      await binding.promise
      if (outcome === "failure") throw new Error("Image session preparation failed")
      return env.real.newSession(...args)
    })
    const prompt = mockOf(client, "prompt").mockImplementation(async (...args) => {
      const accepted = await env.real.prompt(...args)
      await receipt.promise
      return accepted
    })
    const created = vi.fn()
    const sending = vi.fn()
    const message = "Draw a paper bird from this reference"
    const url =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvXkAAAAASUVORK5CYII="
    const attachment = { id: "reference", type: "file" as const, url, mediaType: "image/png", filename: "bird.png" }
    importDraft(DRAFT_SESSION_ID, { text: message, mentions: [], attachments: [attachment], modelId: null })
    const view = render(
      <MainInputModeProvider>
        <DraftChat
          owner="main"
          cwd="/tmp/image-first-send"
          onCwdChange={() => {}}
          onCreated={created}
          onSendingChange={sending}
          onNewChat={() => {}}
          providerSnapshot={providers}
        />
      </MainInputModeProvider>
    )
    const reference = () => view.container.querySelector(`img[src="${url}"]`)
    try {
      const send = view.getByRole("button", { name: "Send" })
      await waitFor(() => expect(send).toBeEnabled())
      const draftId = must(created.mock.lastCall, "ordinary draft")[0] as string
      expect(prepare).not.toHaveBeenCalled()
      fireEvent.click(view.getByRole("button", { name: "Images" }))
      await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1))
      expect(prepare.mock.lastCall?.[1]).toMatchObject({
        draft: true,
        meta: { alwith: { draft: true, inputMode: "image" } }
      })
      expect(view.getByRole("textbox")).toHaveValue(message)
      fireEvent.click(view.getByRole("button", { name: "Chat" }))
      fireEvent.click(view.getByRole("button", { name: "Images" }))
      expect(prepare).toHaveBeenCalledTimes(1)
      expect(drafts.get(draftId)?.attachments).toEqual([attachment])
      if (outcome === "ready") {
        await act(() => Promise.try(binding.resolve))
        await waitFor(() => expect(Object.keys(env.real.state.drafts)).toHaveLength(2))
        fireEvent.click(view.getByRole("button", { name: "Chat" }))
        fireEvent.click(view.getByRole("button", { name: "Images" }))
        expect(prepare).toHaveBeenCalledTimes(1)
      }
      if (outcome === "chat") fireEvent.click(view.getByRole("button", { name: "Chat" }))
      fireEvent.click(send)
      const log = await view.findByRole("log", { name: "Conversation" })
      expect(await within(log).findByText(message)).toBeVisible()
      expect(reference()).toBeVisible()
      expect(view.getByRole("textbox")).toHaveValue("")
      if (outcome === "pending" || outcome === "failure") {
        expect(prompt).not.toHaveBeenCalled()
        expect(env.real.session(draftId).items).toEqual([])
        expect(env.real.state.sessionList).toEqual([])
        await act(() => Promise.try(binding.resolve))
      }
      if (outcome === "failure") {
        await waitFor(() => expect(view.getByRole("textbox")).toHaveValue(message))
        expect(view.getAllByText(message)).toEqual([view.getByRole("textbox")])
        expect(drafts.get(draftId)?.attachments).toEqual([attachment])
        expect(view.getByRole("button", { name: "Images" })).toHaveAttribute("aria-pressed", "true")
        expect(send).toBeEnabled()
        expect(prompt).not.toHaveBeenCalled()
        return
      }

      await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1))
      const target = must(prompt.mock.lastCall, "sent prompt")[0]
      if (outcome === "chat") expect(target).toBe(draftId)
      else expect(target).not.toBe(draftId)
      await waitFor(() => expect(env.real.session(target).items.some((item) => item.kind === "user")).toBe(true))
      expect(view.getAllByText(message)).toHaveLength(1)
      expect(reference()).toBeVisible()
      await act(() => Promise.try(receipt.resolve))
      await waitFor(() =>
        expect(sending.mock.calls).toEqual([
          [target, true],
          [target, false]
        ])
      )
      if (outcome === "chat") {
        await act(() => Promise.try(binding.resolve))
        const imageDraftId = (await must(prepare.mock.results[0], "image draft preparation").value) as string
        await waitFor(() => expect(env.real.state.sessions[imageDraftId]).toBeUndefined())
      }
      await waitFor(() => expect(env.real.state.drafts).toEqual({}))
      if (outcome === "chat") expect(transferTerminals).not.toHaveBeenCalled()
      else {
        expect(transferTerminals).toHaveBeenCalledWith(draftId, target)
        expect(env.real.state.sessionWindows[target]).toBe("main")
      }
      expect(view.getAllByText(message)).toHaveLength(1)
      expect(reference()).toBeVisible()
    } finally {
      binding.resolve()
      receipt.resolve()
      await act(() => Promise.try(() => view.unmount()))
      availability.mockRestore()
      preferences.mockRestore()
      saveMode.mockRestore()
      transferTerminals.mockRestore()
      open.mockRestore()
      vi.unstubAllGlobals()
      env.restore()
    }
  }
)

test("floating first send leaves the window interactive while acceptance is pending", async () => {
  const env = await windowEnvironment(true)
  let release!: () => void
  const receipt = new Promise<void>((resolve) => {
    release = resolve
  })
  mockOf(client, "prompt").mockImplementation(async (...args) => {
    const sent = await env.real.prompt(...args)
    await receipt
    return sent
  })
  const view = render(<ChatWindow preferences={windowPreferences} />)
  try {
    await waitFor(() => expect(view.getByRole("textbox")).toBeEnabled())
    fireEvent.change(view.getByRole("textbox"), { target: { value: "Floating message before receipt" } })
    await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
    fireEvent.click(view.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(view.getByText("Floating message before receipt")).toBeVisible())
    expect(view.getByRole("main")).not.toHaveAttribute("inert")
    expect(view.getByRole("main")).not.toHaveAttribute("aria-busy")
    const input = view.getByRole("textbox")
    fireEvent.change(input, { target: { value: "Next floating draft" } })
    await act(() => Promise.try(release))
    await waitFor(() => expect(view.getByRole("textbox")).not.toBe(input))
    expect(view.getByRole("textbox")).toHaveValue("Next floating draft")
    expect(view.getByText("Floating message before receipt")).toBeVisible()
  } finally {
    release()
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("sending after default-directory resolution keeps the submitted conversation selected", async () => {
  const { fake, real, restore } = await environment()
  let accept!: () => void
  const receipt = new Promise<void>((resolve) => {
    accept = resolve
  })
  vi.spyOn(client, "prompt").mockImplementation(async (...args) => {
    const sent = await real.prompt(...args)
    await receipt
    return sent
  })
  let release: (() => void) | undefined
  fake.newSessionDelay.current = () =>
    new Promise((resolve) => {
      release = resolve
    })
  importDraft(DRAFT_SESSION_ID, { text: "first launch", mentions: [], attachments: [], modelId: null })
  let selected: string | null = null
  function Surface() {
    const [cwd, setCwd] = useState<string | null>(null)
    const [id, setId] = useState<string | null>(null)
    const [sendingId, setSendingId] = useState<string | null>(null)
    const draft = useApp((state) => id === null || Boolean(state.draftSessions[id]))
    if (id && !draft && sendingId !== id) return <div data-testid="submitted">{id}</div>
    return (
      <DraftChat
        owner="main"
        cwd={cwd}
        onCwdChange={setCwd}
        onCreated={(value) => {
          selected = value
          setId(value)
        }}
        onSendingChange={(value, sending) => setSendingId(sending ? value : null)}
        onNewChat={() => {}}
        providerSnapshot={providers}
      />
    )
  }
  const view = render(<Surface />)
  try {
    await waitFor(() => expect(release).toBeDefined())
    fake.newSessionDelay.current = null
    await act(() => Promise.try(() => must(release, "default preparation")()))
    await waitFor(() => expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false))
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
    await waitFor(() => expect(real.state.sessionList).toHaveLength(1))
    await waitFor(() => expect(view.queryByRole("status")).toBeNull())
    expect(fake.modelHints.size).toBe(1)
    expect(Object.keys(real.state.draftSessions)).toHaveLength(0)
    await act(() => Promise.try(() => accept()))
    await waitFor(() =>
      expect(view.getByTestId("submitted").textContent).toBe(must<string>(selected, "selected conversation"))
    )
    expect(fake.modelHints.size).toBe(1)
    expect(Object.keys(real.state.draftSessions)).toHaveLength(0)
    expect(real.session(must<string>(selected, "submitted session")).items.some((item) => item.kind === "user")).toBe(
      true
    )
  } finally {
    release?.()
    accept()
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("the composer stays visible while initial providers and the native draft are loading", async () => {
  const { fake, real, restore } = await environment()
  importDraft(DRAFT_SESSION_ID, { text: "saved input", mentions: [], attachments: [], modelId: null })
  let release: (() => void) | undefined
  fake.newSessionDelay.current = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const props = {
    owner: "main" as const,
    cwd: "/tmp/initial-project",
    onCwdChange: () => {},
    onCreated: () => {},
    onSendingChange: () => {},
    onNewChat: () => {}
  }
  const view = render(<DraftChat {...props} providerSnapshot={null} />)
  try {
    const input = view.getByRole("textbox") as HTMLTextAreaElement
    expect(input.value).toBe("saved input")
    expect(input.disabled).toBe(false)
    expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
    expect(view.getByRole("button", { name: "Send" }).getAttribute("aria-busy")).toBe("true")
    expect(view.queryByTestId("model-trigger")).toBeNull()
    expect(view.container.querySelector(".chat-project-picker")).toHaveAttribute("aria-busy", "true")
    expect(view.container.querySelector(".chat-project-picker .lucide-loader-circle")).toBeNull()
    expect(view.container.querySelector(".chat-project-picker .lucide-folder-closed")).toBeVisible()
    expect(Object.keys(real.state.sessions)).toHaveLength(0)
    view.rerender(<DraftChat {...props} providerSnapshot={providers} />)
    await waitFor(() => expect(release).toBeDefined())
    expect(view.getByRole("textbox")).toBe(input)
    expect(input.disabled).toBe(false)
    await act(() => Promise.try(() => must(release, "initial session creation")()))
    await waitFor(() => expect(view.getByTestId("model-trigger")).toBeTruthy())
    expect(view.getByRole("textbox")).toBe(input)
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("saved input")
    expect(view.getByTestId("model-trigger")).toHaveTextContent(/^GPT-6.1 Sol$/)
    expect(view.container.querySelector(".chat-project-picker")).toHaveAttribute("aria-busy", "false")
    expect(view.container.querySelector(".chat-project-picker .lucide-loader-circle")).toBeNull()
    expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false)
    expect(Object.keys(real.state.sessions)).toHaveLength(1)
    expect(real.state.sessionList).toHaveLength(0)
  } finally {
    release?.()
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("initial preparation failure preserves input, exposes diagnostics and retries without sending", async () => {
  const { restore } = await environment()
  importDraft(DRAFT_SESSION_ID, { text: "retry input", mentions: [], attachments: [], modelId: null })
  const failure = vi.spyOn(client, "prepareDraft").mockRejectedValueOnce(new Error("Preparation failed"))
  const view = render(
    <DraftChat
      owner="main"
      onReconnect={async () => {}}
      cwd="/tmp/retry"
      onCwdChange={() => {}}
      onCreated={() => {}}
      onSendingChange={() => {}}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  try {
    const alert = await view.findByRole("alert")
    expect(alert).toHaveTextContent("Couldn’t create conversation")
    expect(view.queryByText("Preparation failed")).toBeNull()
    fireEvent.click(within(alert).getByRole("button", { name: "Details" }))
    expect(alert).toHaveTextContent("Preparation failed")
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.queryByRole("button", { name: "Send" })).toBeNull()
    expect(drafts.get(DRAFT_SESSION_ID)?.text).toBe("retry input")
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
    expect(view.queryByRole("alert")).toBeNull()
    expect(view.getByRole("textbox")).toHaveValue("retry input")
    expect(failure).toHaveBeenCalledTimes(2)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    failure.mockRestore()
    restore()
  }
})

test("new chat prepares once under StrictMode and exposes the real model before sending", async () => {
  const { fake, real, restore } = await environment()
  let selected: string | null = null
  function Surface() {
    const [cwd, setCwd] = useState<string | null>(null)
    return (
      <DraftChat
        owner="main"
        cwd={cwd}
        onCwdChange={setCwd}
        onCreated={(id) => {
          selected = id
        }}
        onSendingChange={() => {}}
        providerSnapshot={providers}
        onNewChat={() => {
          throw new Error("Unexpected new chat")
        }}
      />
    )
  }
  const view = render(
    <StrictMode>
      <Surface />
    </StrictMode>
  )
  try {
    await waitFor(() => expect(view.getByTestId("model-trigger")).toHaveTextContent(/^GPT-6.1 Sol$/))
    await waitFor(() => expect(view.getByRole("textbox").hasAttribute("disabled")).toBe(false))
    expect(selected).not.toBeNull()
    expect(fake.modelHints.size).toBe(1)
    expect(real.session(must<string>(selected, "selected draft")).cwd).toBe("/Users/mac/Documents/ALwith")
    expect(real.session(must<string>(selected, "selected draft")).items).toEqual([])
    expect(real.state.sessionList).toEqual([])
    await act(() => Promise.try(() => fireEvent.click(view.getByTestId("model-trigger"))))
    expect(view.getByRole("menuitemradio", { name: "GPT-6.1 Sol" })).toBeTruthy()
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test.each(["hello", ""])(
  "first send with text %j clears persisted file references before the normal composer mounts",
  async (text) => {
    const { real, restore } = await environment()
    importDraft(DRAFT_SESSION_ID, { text, mentions: ["/tmp/source.ts"], attachments: [], modelId: null })
    let prepared: string | null = null
    function Surface() {
      const [id, setId] = useState<string | null>(null)
      const [sending, setSending] = useState(false)
      const session = useSession(id)
      const draft = useApp((state) => id === null || Boolean(state.draftSessions[id]))
      if (!draft && !sending && session) return <Composer session={session} />
      return (
        <DraftChat
          owner="main"
          cwd="/tmp/first-send"
          onCwdChange={() => {}}
          onCreated={(value) => {
            prepared = value
            setId(value)
          }}
          onSendingChange={(_id, sending) => setSending(sending)}
          providerSnapshot={providers}
          onNewChat={() => {}}
        />
      )
    }
    const view = render(<Surface />)
    try {
      await waitFor(() => expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false))
      await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
      await waitFor(() => expect(real.state.draftSessions[must<string>(prepared, "prepared draft")]).toBeUndefined())
      await waitFor(() => expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe(""))
      expect(drafts.get(must<string>(prepared, "prepared draft"))?.mentions).toEqual([])
      expect(real.session(must<string>(prepared, "prepared draft")).items.some((item) => item.kind === "user")).toBe(
        true
      )
    } finally {
      await act(() => Promise.try(() => view.unmount()))
      restore()
    }
  }
)

test.each(["draft", "existing"] as const)(
  "%s chat can still send on the original model after an ordinary switch fails",
  async (kind) => {
    const { real, fake, restore } = await environment()
    const toastError = vi.spyOn(toast, "error").mockImplementation(() => "toast")
    fake.gateways.set("deepseek", {
      providerId: "openai",
      apiType: "openai",
      baseUrl: "https://example.test",
      _meta: { codex: { id: "deepseek", name: "DeepSeek" }, alwith: { models: [{ id: "deepseek-flash" }] } }
    })
    await real.connect()
    const cwd = "/tmp/model-switch"
    const existing = kind === "existing" ? await real.newSession(cwd, null, "main") : null
    importDraft(existing ?? DRAFT_SESSION_ID, {
      text: "send on the original model",
      mentions: ["/tmp/source.ts"],
      attachments: [],
      modelId: null
    })
    const shared = { onReconnect: async () => {}, onNewChat: () => {} }
    const view = render(
      existing ? (
        <ChatView {...shared} session={real.session(existing)} onDeleted={() => {}} />
      ) : (
        <DraftChat
          {...shared}
          owner="main"
          cwd={cwd}
          onCwdChange={() => {}}
          onCreated={() => {}}
          onSendingChange={() => {}}
          providerSnapshot={providers}
        />
      )
    )
    try {
      const send = () => view.getByRole("button", { name: "Send" })
      await waitFor(() => expect(send()).toBeEnabled())
      const id = existing ?? must(Object.keys(real.state.draftSessions)[0], "original draft")
      const input = view.getByRole("textbox")
      const trigger = view.getByTestId("model-trigger")
      const original = trigger.textContent
      const failure = new Error(
        "The selected ALwith account model is unavailable. Select another model before sending."
      )
      if (existing) mockOf(client, "setConfig").mockRejectedValueOnce(failure)
      else mockOf(client, "prepareDraft").mockRejectedValueOnce(failure)
      fireEvent.click(trigger)
      const target = await view.findByText("deepseek-flash")
      toastError.mockClear()
      fireEvent.click(target)
      await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1))
      expect(toastError).toHaveBeenCalledWith(failure.message)
      expect(view.container.querySelector("[data-session-notice]")).toBeNull()
      expect(view.getByRole("textbox")).toBe(input)
      expect(input).toHaveValue("send on the original model")
      expect(view.getByTestId("model-trigger").textContent).toBe(original)
      expect(drafts.get(id)?.mentions).toEqual(["/tmp/source.ts"])
      expect(fake.deleted.has(id)).toBe(false)
      await waitFor(() => expect(send()).toBeEnabled())
      await act(() => Promise.try(() => fireEvent.click(send())))
      await waitFor(() => expect(real.session(id).items.some((item) => item.kind === "user")).toBe(true))
      expect(toastError).toHaveBeenCalledTimes(1)
    } finally {
      await act(() => Promise.resolve(view.unmount()))
      toastError.mockRestore()
      restore()
    }
  }
)

test("choosing a gateway in a prepared draft preserves input and sends on a newly created target-model session", async () => {
  const { real, fake, restore } = await environment()
  fake.gateways.set("deepseek", {
    providerId: "openai",
    apiType: "openai",
    baseUrl: "https://example.test",
    _meta: { codex: { id: "deepseek", name: "DeepSeek" }, alwith: { models: [{ id: "deepseek-flash" }] } }
  })
  importDraft(DRAFT_SESSION_ID, {
    text: "preserve this question",
    mentions: ["/tmp/source.ts"],
    attachments: [],
    modelId: null
  })
  let selected: string | null = null
  const view = render(
    <DraftChat
      owner="main"
      cwd="/tmp/model-picker"
      onReconnect={async () => {}}
      onCwdChange={() => {}}
      onCreated={(id) => {
        selected = id
      }}
      onSendingChange={() => {}}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  try {
    await waitFor(() => expect(view.getByRole("button", { name: "Send" })).not.toBeDisabled())
    const original = must<string>(selected, "original draft")
    const input = view.getByRole("textbox")
    const pending = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    mockOf(client, "prepareDraft").mockImplementationOnce(async (...args) => {
      entered.resolve()
      await pending.promise
      return real.prepareDraft(...args)
    })
    try {
      await act(() => Promise.try(() => fireEvent.click(view.getByTestId("model-trigger"))))
      await act(() => Promise.try(() => fireEvent.click(view.getByText("deepseek-flash"))))
      await entered.promise
      expect(view.getByRole("textbox")).toBe(input)
      expect(input).toHaveValue("preserve this question")
      expect(view.queryByText("Switching models…")).toBeNull()
      expect(view.getByRole("button", { name: "Send" })).toBeDisabled()
    } finally {
      pending.resolve()
    }
    await waitFor(() => expect(selected).not.toBe(original))
    await waitFor(() => expect(view.getByRole("button", { name: "Send" })).not.toBeDisabled())
    const replacement = must<string>(selected, "replacement draft")
    expect(fake.modelHints.get(replacement)).toBe("deepseek-flash")
    expect(fake.configChanges).toEqual([])
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("preserve this question")
    expect(drafts.get(replacement)?.mentions).toEqual(["/tmp/source.ts"])
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
    await waitFor(() => expect(real.session(replacement).items.some((item) => item.kind === "user")).toBe(true))
    expect(fake.deleted.has(original)).toBe(true)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test.each([false, true])(
  "an authentication failure leaves applied providers selectable and preserves input: existing draft=%s",
  async (existing) => {
    const { real, fake, restore } = await environment()
    const provider = {
      id: "custom_recovery",
      name: "Recovery provider",
      baseUrl: "https://example.test",
      models: [{ api_id: "recovery-model", label: "Recovery model" }]
    }
    const model = gatewayModelId(provider.id, provider.models[0].api_id)
    fake.gateways.set(provider.id, {
      providerId: "openai",
      apiType: "openai",
      baseUrl: provider.baseUrl,
      _meta: { codex: { id: provider.id, name: provider.name }, alwith: { models: [{ id: model }] } }
    })
    const snapshot: ProviderSnapshot = {
      ...providers,
      providers: {
        deepseek: { configured: true, region: null, base_url: null, modelIds: [] }
      },
      customProviders: [provider]
    }
    const attachment = {
      id: "draft-image",
      type: "file" as const,
      mediaType: "image/png",
      filename: "draft.png",
      url: "data:image/png;base64,aW1hZ2U="
    }
    importDraft(DRAFT_SESSION_ID, {
      text: "keep this question",
      mentions: ["/tmp/source.ts"],
      attachments: [attachment],
      modelId: null
    })
    const props = {
      owner: "main" as const,
      onCwdChange: () => {},
      onCreated: vi.fn<(id: string) => void>(),
      onSendingChange: () => {},
      onNewChat: () => {},
      providerSnapshot: snapshot
    }
    const view = render(
      <DraftChat
        {...props}
        cwd={existing ? "/tmp/original" : "/needs-auth"}
        providerSnapshot={existing ? snapshot : { ...snapshot, revision: 2, status: "pending" }}
      />
    )
    try {
      if (existing) {
        await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
        view.rerender(<DraftChat {...props} cwd="/needs-auth" />)
      }
      if (!existing) {
        expect(await view.findByRole("status")).toHaveTextContent(authHelp)
        expect(view.queryByText("Authentication required")).not.toBeInTheDocument()
        fireEvent.click(view.getByTestId("model-trigger"))
        expect(view.queryByRole("menuitemradio")).not.toBeInTheDocument()
        view.rerender(<DraftChat {...props} cwd="/needs-auth" />)
      }
      await waitFor(() => expect(view.getByTestId("model-trigger")).toBeEnabled())
      expect(view.queryByRole("status")).not.toBeInTheDocument()
      expect(view.getByRole("button", { name: "Send" })).toBeDisabled()
      fireEvent.click(view.getByTestId("model-trigger"))
      const models = view.getAllByRole("menuitemradio")
      expect(models.map((item) => item.textContent)).toEqual(["Recovery model"])

      const started = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      fake.newSessionDelay.current = () => {
        started.resolve()
        return release.promise
      }
      fireEvent.click(view.getByRole("menuitemradio", { name: "Recovery model" }))
      try {
        await started.promise
        expect(view.queryByRole("status")).not.toBeInTheDocument()
        expect(view.getByRole("button", { name: "Send" })).toBeDisabled()
      } finally {
        await act(() => Promise.try(() => release.resolve()))
      }
      await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
      expect(view.queryByRole("status")).not.toBeInTheDocument()
      expect(view.getByRole("textbox")).toHaveValue("keep this question")
      const [id] = must(props.onCreated.mock.lastCall, "recovered draft")
      expect(real.session(id).cwd).toBe("/needs-auth")
      expect(fake.modelHints.get(id)).toBe(model)
      expect(drafts.get(id)?.mentions).toEqual(["/tmp/source.ts"])
      expect(drafts.get(id)?.attachments).toEqual([attachment])
    } finally {
      await act(() => Promise.try(() => view.unmount()))
      restore()
    }
  }
)

test("a queued directory failure retains the last successful replacement and its input", async () => {
  const { fake, real, restore } = await environment()
  importDraft(DRAFT_SESSION_ID, { text: "keep this input", mentions: [], attachments: [], modelId: null })
  let selected: string | null = null
  let release: (() => void) | undefined
  fake.newSessionDelay.current = (cwd) =>
    cwd === "/tmp/slow-project"
      ? new Promise((resolve) => {
          release = resolve
        })
      : Promise.resolve()
  const props = {
    owner: "main" as const,
    onCwdChange: () => {},
    onCreated: (id: string) => {
      selected = id
    },
    onSendingChange: () => {},
    providerSnapshot: providers,
    onNewChat: () => {}
  }
  const view = render(<DraftChat {...props} cwd="/tmp/original" />)
  try {
    await waitFor(() => expect(selected).not.toBeNull())
    const original = must<string>(selected, "selected draft")
    view.rerender(<DraftChat {...props} cwd="/tmp/slow-project" />)
    await waitFor(() => expect(release).toBeDefined())
    expect(view.getByRole("button", { name: "slow-project" })).toBeVisible()
    expect(view.container.querySelector(".chat-project-picker")).toHaveAttribute("aria-busy", "true")
    expect(view.container.querySelector(".chat-project-picker .lucide-loader-circle")).toBeNull()
    expect(view.container.querySelector(".chat-project-picker .lucide-folder-closed")).toBeVisible()
    view.rerender(<DraftChat {...props} cwd="/needs-auth" />)
    await act(() => Promise.try(() => must(release, "pending session creation")()))
    await waitFor(() => expect(view.getByRole("status")).toHaveTextContent(authHelp))
    expect(view.container.querySelector(".chat-project-picker")).toHaveAttribute("aria-busy", "false")
    expect(view.container.querySelector(".chat-project-picker .lucide-loader-circle")).toBeNull()
    expect(selected).not.toBe(original)
    expect(real.session(must<string>(selected, "selected draft")).cwd).toBe("/tmp/slow-project")
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("keep this input")
    expect(fake.deleted.has(must<string>(selected, "selected draft"))).toBe(false)
    expect(Object.keys(real.state.draftSessions)).toEqual([must<string>(selected, "selected draft")])
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test.each([false, true])(
  "a failed first send preserves input and exits the draft only after dispatch: %s",
  async (dispatched) => {
    const { real, restore } = await environment()
    importDraft(DRAFT_SESSION_ID, { text: "keep for retry", mentions: [], attachments: [], modelId: null })
    vi.spyOn(client, "prompt").mockImplementation(async (id, prompt) => {
      if (dispatched) await real.prompt(id, prompt)
      throw new Error("Request failed")
    })
    const sendingStates: boolean[] = []
    const view = render(
      <DraftChat
        owner="main"
        cwd="/tmp/lost-receipt"
        onCwdChange={() => {}}
        onCreated={() => {}}
        onSendingChange={(_id, sending) => {
          sendingStates.push(sending)
        }}
        providerSnapshot={providers}
        onNewChat={() => {}}
      />
    )
    try {
      await waitFor(() => expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false))
      await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
      await waitFor(() => expect(view.getByRole("button", { name: /Send|Steer/ }).hasAttribute("disabled")).toBe(false))
      expect(sendingStates).toEqual([true, false])
      expect(Object.keys(real.state.draftSessions)).toHaveLength(dispatched ? 0 : 1)
      expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("keep for retry")
    } finally {
      await act(() => Promise.try(() => view.unmount()))
      restore()
    }
  }
)

test("a failed project change preserves the real draft and leaves the project picker usable", async () => {
  const { fake, real, restore } = await environment()
  let selected: string | null = null
  const props = {
    owner: "main" as const,
    onCwdChange: () => {},
    onCreated: (id: string) => {
      selected = id
    },
    onSendingChange: () => {},
    providerSnapshot: providers,
    onNewChat: () => {}
  }
  const view = render(<DraftChat {...props} cwd="/tmp/old-project" />)
  try {
    await waitFor(() => expect(selected).not.toBeNull())
    const original = must<string>(selected, "selected draft")
    view.rerender(<DraftChat {...props} cwd="/needs-auth" />)
    await waitFor(() => expect(view.getByRole("status")).toHaveTextContent(authHelp))
    expect(real.state.draftSessions[original]).toBe("main")
    expect(fake.deleted.has(original)).toBe(false)
    expect(view.getByRole("button", { name: "old-project" }).hasAttribute("disabled")).toBe(false)
    view.rerender(<DraftChat {...props} cwd="/tmp/recovered-project" />)
    await waitFor(() => expect(selected).not.toBe(original))
    expect(real.session(must<string>(selected, "selected draft")).cwd).toBe("/tmp/recovered-project")
    expect(fake.deleted.has(original)).toBe(true)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("deleting a sent conversation does not resurrect startup placeholder input", async () => {
  const { fake, real, restore } = await environment()
  let release: (() => void) | undefined
  fake.newSessionDelay.current = () =>
    new Promise<void>((resolve) => {
      release = resolve
    })
  const props = {
    owner: "main" as const,
    cwd: "/tmp/review-draft",
    onCwdChange: () => {},
    onCreated: () => {},
    onSendingChange: () => {},
    onNewChat: () => {},
    providerSnapshot: providers
  }
  let view = render(<DraftChat {...props} />)
  try {
    await waitFor(() => expect(release).toBeDefined())
    const input = view.getByRole("textbox") as HTMLTextAreaElement
    await act(() => {
      return Promise.try(() => {
        fireEvent.input(input, { target: { value: "already sent text" } })
        fireEvent.keyUp(input, { key: "t" })
      })
    })
    fake.newSessionDelay.current = null
    await act(() => Promise.try(() => must(release, "prepare")()))
    await waitFor(() => expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false))
    const id = must(Object.keys(real.state.draftSessions)[0], "draft")
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
    await waitFor(() => expect(real.state.draftSessions[id]).toBeUndefined())
    await waitFor(() => expect(input.value).toBe(""))
    await act(() => Promise.try(() => view.unmount()))
    await act(async () => real.delete(id))
    view = render(<DraftChat {...props} />)
    await waitFor(() => expect(view.getByTestId("model-trigger")).toBeTruthy())
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("")
  } finally {
    release?.()
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("switching writable conversations enables sending only for the selected conversation input", async () => {
  const { real, restore } = await environment()
  await real.connect()
  const first = await real.newSession("/tmp/first-conversation")
  const second = await real.newSession("/tmp/second-conversation")
  function Surface({ id }: { id: string }) {
    const session = must(useSession(id), "selected conversation")
    return <Composer key={id} session={session} />
  }
  const view = render(<Surface id={first} />)
  try {
    await act(() => {
      return Promise.try(() => {
        fireEvent.input(view.getByRole("textbox"), { target: { value: "first draft" } })
        fireEvent.keyUp(view.getByRole("textbox"), { key: "t" })
      })
    })
    expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false)
    view.rerender(<Surface id={second} />)
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("")
    expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true)
    await act(() => {
      return Promise.try(() => {
        fireEvent.input(view.getByRole("textbox"), { target: { value: "second message" } })
        fireEvent.keyUp(view.getByRole("textbox"), { key: "e" })
      })
    })
    expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false)
    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Send" }))))
    await waitFor(() => expect(real.session(second).items.some((item) => item.kind === "user")).toBe(true))
    expect(real.session(first).items.some((item) => item.kind === "user")).toBe(false)
    view.rerender(<Surface id={first} />)
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("first draft")
    expect(view.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false)
    expect(view.getByRole("button", { name: "Send" }).getAttribute("aria-busy")).toBe("false")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("returning a floating draft transfers its input and releases the surface only after acceptance", async () => {
  const env = await windowEnvironment()
  const requests: { target: string; action: Parameters<typeof chatWindow.requestChatSurface>[1] }[] = []
  let reject = true
  const request = vi.spyOn(chatWindow, "requestChatSurface").mockImplementation((target, action) => {
    return Promise.try(() => {
      if (action.type === "restore") return null
      requests.push({ target, action })
      if (reject) throw new Error("Main window is busy")
      return null
    })
  })
  importDraft(DRAFT_SESSION_ID, { text: "return this input", mentions: [], attachments: [], modelId: null })
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={windowPreferences} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => env.present())
    await waitFor(() => expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("return this input"))
    const id = must(Object.keys(env.real.state.draftSessions)[0], "floating draft")
    const returnToMain = async (): Promise<void> => {
      await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "More actions" }))))
      await act(() => Promise.try(() => fireEvent.click(view.getByRole("menuitem", { name: "Return to main window" }))))
    }
    await returnToMain()
    expect(env.hidden).toBe(false)
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("return this input")
    reject = false
    await returnToMain()
    await waitFor(() => expect(env.hidden).toBe(true))
    expect(view.queryByRole("textbox")).toBeNull()
    expect(requests).toEqual(
      [0, 1].map(() => ({
        target: "main",
        action: {
          type: "present",
          transfer: {
            sessionId: id,
            cwd: windowPreferences.lastProjectDirectory,
            draft: { text: "return this input", mentions: [], attachments: [], modelId: null }
          }
        }
      }))
    )
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    request.mockRestore()
    env.restore()
  }
})

test("extension drafts fill the mounted composer without sending and protect existing input", async () => {
  const { setComposerDraft, appendComposerDraft } = await import("@alwith/module-chat/conversation")
  const { real, restore } = await environment()
  await real.connect()
  const id = await real.prepareDraft("main", "/tmp/extension-draft")
  const view = render(<Composer session={real.session(id)} />)
  try {
    await act(() => Promise.try(() => setComposerDraft(id, "Review this before sending")))
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Review this before sending")
    expect(drafts.get(id)?.text).toBe("Review this before sending")
    expect(real.session(id).items.filter((item) => item.kind === "user")).toHaveLength(0)
    expect(() => setComposerDraft(id, "replacement")).toThrow("already has a draft")
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Review this before sending")
    await act(() => Promise.try(() => appendComposerDraft(id, "Device element context")))
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "Review this before sending\n\nDevice element context"
    )
    expect(real.session(id).items.filter((item) => item.kind === "user")).toHaveLength(0)
    await act(() => Promise.try(() => view.unmount()))
    expect(() => setComposerDraft(id, "after close")).toThrow("composer is not open")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test.each(["attachments", "mentions"] as const)("extension drafts preserve existing %s and model", async (content) => {
  const { setComposerDraft } = await import("@alwith/module-chat/conversation")
  const { real, restore } = await environment()
  await real.connect()
  const id = await real.prepareDraft("main", "/tmp/extension-draft")
  const original = {
    text: "",
    attachments:
      content === "attachments"
        ? [{ id: "image", type: "file" as const, mediaType: "image/png", url: "data:image/png;base64,aW1hZ2U=" }]
        : [],
    mentions: content === "mentions" ? ["/tmp/report.md"] : [],
    modelId: "keep/model"
  }
  importDraft(id, original)
  const view = render(<Composer session={real.session(id)} />)
  try {
    expect(() => setComposerDraft(id, "replacement")).toThrow("already has a draft")
    expect(drafts.get(id)).toEqual(original)
    expect(real.session(id).items.filter((item) => item.kind === "user")).toHaveLength(0)
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("packaged Plugin SDK fills the real U composer through the public chat bridge", async () => {
  const { ExtensionHost } = await import("@alwith/module-extension/host")
  const { extensionApiVersion } = await import("@alwith/module-extension")
  const { createPluginExtension, Plugin } = await import("@alwith/module-extension/plugin")
  const { createMemoryData } = await import("@alwith/module-extension/testing")
  const { createExtensionChatBridge } = await import("@/features/extensions/chat/bridge")
  const { setExtensionDraft, sendExtensionMessage } = await import("@/features/extensions/chat/chat")
  const { setComposerDraft } = await import("@alwith/module-chat/conversation")
  const { real, restore } = await environment()
  await real.connect()
  const id = await real.prepareDraft("main", "/tmp/extension-draft")
  const view = render(<Composer session={real.session(id)} />)
  let presented = false
  let application: import("@alwith/module-extension/plugin").PluginApp | undefined
  const dependencies = {
    session: (target: string) => (target === id ? { cwd: "/tmp/extension-draft" } : null),
    skills: () => Promise.resolve([]),
    writeDraft: setComposerDraft,
    present: () => {
      presented = true
    },
    prompt: async (target: string, text: string) => {
      await real.prompt(target, [{ type: "text", text }])
    }
  }
  const chat = createExtensionChatBridge({
    check: () => {},
    session: () => ({ id, cwd: "/tmp/extension-draft", title: "Chat" }),
    send: (target, text) => sendExtensionMessage(target, text, [], dependencies),
    setDraft: (target, text) => setExtensionDraft(target, text, [], dependencies)
  })
  const host = new ExtensionHost({
    apiVersion: extensionApiVersion,
    capabilities: {
      "plugin.host": {
        version: "1.0.0",
        value: {
          ...chat,
          fetch: () => Promise.try(() => new Response("")),
          captureChatContext: () => {},
          openView: () => {},
          notify: () => ({ hide() {}, setMessage() {} }),
          language: () => "en",
          primary: true,
          openExternal: async () => {},
          vault: { write: async () => {}, remove: async () => {} }
        }
      }
    },
    contributions: { commands: "1.0.0", surfaces: "1.0.0", settingsPages: "1.0.0" }
  })
  const manifest = {
    manifestVersion: 3 as const,
    id: "chat-fixture",
    name: "Chat",
    version: "1.0.0",
    entry: "main.js",
    dependencies: { "@alwith/module-extension": "^0.6.0" },
    hosts: {},
    dataSchemaVersion: 1
  }
  try {
    await host.activate(
      manifest,
      "fixture",
      (context) =>
        createPluginExtension(context, {
          manifest,
          create(_api, app, metadata) {
            application = app
            return new Plugin(app, metadata)
          }
        }),
      { data: createMemoryData(), resource: (path) => path }
    )
    const app = must(application, "plugin application")
    await act(async () => app.chat.setDraft("Draft from a plugin"))
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Draft from a plugin")
    expect(presented).toBe(true)
    expect(real.session(id).items.some((item) => item.kind === "user")).toBe(false)
    await act(async () => app.chat.sendMessage("Send directly"))
    expect(real.session(id).items.some((item) => item.kind === "user")).toBe(true)
    expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Draft from a plugin")
  } finally {
    await host.dispose()
    await act(() => Promise.try(() => view.unmount()))
    restore()
  }
})

test("floating background sessions reopen in their host and returning one hides the window", async () => {
  const env = await windowEnvironment()
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={windowPreferences} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    await act(() => client.connect())
    let first = ""
    let second = ""
    await act(async () => {
      first = await env.real.newSession("/tmp/first", null, "chat")
      second = await env.real.newSession("/tmp/second", null, "chat")
    })
    importDraft(first, { text: "first unsent input", mentions: [], attachments: [], modelId: null })
    await act(() => env.present(first))
    await waitFor(() => expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("first unsent input"))
    await act(() => env.present(second))
    expect(env.real.state.sessionWindows).toMatchObject({ [first]: "chat", [second]: "chat" })
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(second, true)
    await act(() => env.present(first))
    await waitFor(() => expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("first unsent input"))
    await act(() => env.present(second))
    let transfer: chatWindow.ChatTransfer | null = null
    await act(async () => {
      transfer = await env.release(first)
    })
    expect(transfer).toMatchObject({ sessionId: first, cwd: "/tmp/first", draft: { text: "first unsent input" } })
    expect(env.hidden).toBe(true)
    expect(chatWindow.publishChatWindowSurface).toHaveBeenLastCalledWith(second, false)
    await act(() => env.real.open(first, "/tmp/first", "main"))
    expect(env.real.state.sessionWindows).toMatchObject({ [first]: "main", [second]: "chat" })
    await act(async () => {
      await expect(env.present(first)).rejects.toThrow("conversation changed")
    })
    await act(() => env.real.close(first))
    expect(env.real.state.sessionWindows[first]).toBeUndefined()
    expect(env.real.state.sessionWindows[second]).toBe("chat")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test("floating window readiness survives a failed connection and a later explicit open", async () => {
  const env = await windowEnvironment()
  const connect = mockOf(client, "connect")
  connect.mockImplementationOnce(() => {
    return Promise.try(() => {
      throw new Error("Main host is not ready")
    })
  })
  const view = render(
    <ThemeProvider>
      <ChatWindow preferences={windowPreferences} />
    </ThemeProvider>
  )
  try {
    await waitFor(() => expect(env.ready()).toBe(true))
    expect(connect).not.toHaveBeenCalled()
    expect(chatWindow.announceChatReady).toHaveBeenCalled()
    await act(async () => {
      await expect(env.present()).rejects.toThrow("Main host is not ready")
    })
    expect(env.ready()).toBe(true)
    expect(env.hidden).toBe(true)
    await act(() => env.present())
    expect(env.hidden).toBe(false)
    await waitFor(() => expect(view.getByRole("textbox")).toBeTruthy())
    expect(env.real.state.connection).toBe("ready")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    env.restore()
  }
})

test.each(["main", "chat"] as const)(
  "%s first-send forms remain visible before prompt acceptance reaches the surface",
  async (owner) => {
    const env = await environment()
    let release!: () => void
    const receipt = new Promise<void>((resolve) => {
      release = resolve
    })
    mockOf(client, "prompt").mockImplementation(async (...args) => {
      const sent = await env.real.prompt(...args)
      await receipt
      return sent
    })
    let selected: string | null = null
    const view = render(
      <ThemeProvider>
        <DraftChat
          owner={owner}
          cwd="/tmp/question-before-receipt"
          onCwdChange={() => {}}
          onCreated={(id) => {
            selected = id
          }}
          onSendingChange={() => {}}
          onNewChat={() => {}}
          providerSnapshot={providers}
        />
      </ThemeProvider>
    )
    let answer: Promise<unknown> | undefined
    try {
      await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeDisabled())
      await waitFor(() => expect(selected).not.toBeNull())
      fireEvent.change(view.getByRole("textbox"), { target: { value: "Ask before accepting this first send" } })
      await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
      fireEvent.click(view.getByRole("button", { name: "Send" }))
      await waitFor(() => expect(env.real.state.draftSessions[must(selected, "question session")]).toBeUndefined())
      answer = env.fake.requestForm({
        sessionId: must<string>(selected, "question session"),
        mode: "form",
        message: "Choose while the first send is still being accepted",
        requestedSchema: {
          type: "object",
          properties: { choice: { type: "string", enum: ["Alpha", "Beta"] } },
          required: ["choice"]
        }
      })
      await waitFor(() => expect(env.real.state.actions).toHaveLength(1))
      await waitFor(() => expect(view.getByRole("dialog")).toBeVisible())
      fireEvent.click(view.getByRole("radio", { name: "Beta" }))
      fireEvent.click(view.getByRole("button", { name: "Submit" }))
      expect(await answer).toMatchObject({ action: "accept", content: { choice: "Beta" } })
    } finally {
      await act(async () => {
        for (const action of env.real.state.actions) env.real.respond(action.id, { action: "cancel" })
        release()
        await answer
      })
      view.unmount()
      env.restore()
    }
  }
)

test("a collection draft is saved only after its first send is accepted", async () => {
  const env = await environment()
  const collections = await import("@/features/collection/collections")
  const saved = vi.spyOn(collections, "dispatchCollection").mockResolvedValue()
  importDraft(DRAFT_SESSION_ID, { text: "Save this conversation", mentions: [], attachments: [], modelId: null })
  let sessionId: string | null = null
  const view = render(
    <DraftChat
      owner="main"
      collectionId="work"
      cwd="/tmp/collection"
      onCwdChange={() => {}}
      onCreated={(id) => {
        sessionId = id
      }}
      onSendingChange={() => {}}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  try {
    await waitFor(() => expect(view.getByRole("button", { name: "Send" })).toBeEnabled())
    expect(sessionId).not.toBeNull()
    expect(saved).not.toHaveBeenCalled()
    await act(() => Promise.resolve(fireEvent.click(view.getByRole("button", { name: "Send" }))))
    await waitFor(() => expect(saved).toHaveBeenCalledExactlyOnceWith({ type: "add", collectionId: "work", sessionId }))
  } finally {
    await act(() => Promise.resolve(view.unmount()))
    saved.mockRestore()
    env.restore()
  }
})

test("draft model recovery hides input through a failed switch and a retry of the same model", async () => {
  const env = await environment()
  await env.real.connect()
  env.real.store.setState({ nativeModels: [{ id: "retry-model", label: "Retry model" }] })
  importDraft(DRAFT_SESSION_ID, { text: "keep my text", mentions: [], attachments: [], modelId: null })
  const first = Promise.withResolvers<string>()
  const second = Promise.withResolvers<void>()
  const prepare = mockOf(client, "prepareDraft")
    .mockRejectedValueOnce(
      new Error("The selected ALwith account model is unavailable. Select another model before sending.")
    )
    .mockReturnValueOnce(first.promise)
    .mockImplementationOnce(async (...args) => {
      await second.promise
      return env.real.prepareDraft(...args)
    })
  const view = render(
    <DraftChat
      owner="main"
      onReconnect={async () => {}}
      cwd="/tmp/model-retry"
      onCwdChange={() => {}}
      onCreated={() => {}}
      onSendingChange={() => {}}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  const select = async () => {
    fireEvent.click(await view.findByRole("button", { name: "Switch model" }))
    const item = await view.findByRole("menuitemradio", { name: "Retry model" })
    expect(item).not.toHaveAttribute("aria-checked", "true")
    fireEvent.click(item)
    expect(await view.findByText("Switching models…")).toBeVisible()
    expect(view.getByRole("status")).toHaveTextContent("Retry model")
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.queryByRole("button", { name: "Send" })).toBeNull()
  }
  try {
    await select()
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
    first.reject(new Error("Temporarily unavailable"))
    await view.findByText("Couldn’t switch models")
    expect(view.queryByRole("textbox")).toBeNull()
    await select()
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(3))
    second.resolve()
    await waitFor(() => expect(view.getByRole("textbox")).toHaveValue("keep my text"))
    expect(view.queryByText("Switching models…")).toBeNull()
    expect(view.queryByRole("alert")).toBeNull()
  } finally {
    await act(() => Promise.resolve(view.unmount()))
    env.restore()
  }
})

test("unavailable account models hide the composer, retain the draft and link to settings", async () => {
  const { fake, restore } = await environment()
  importDraft(DRAFT_SESSION_ID, { text: "keep this draft", mentions: [], attachments: [], modelId: null })
  const message = "The selected ALwith account model is unavailable. Select another model before sending."
  const failure = vi.spyOn(client, "prepareDraft").mockRejectedValueOnce(new Error(message))
  const view = render(
    <DraftChat
      owner="main"
      onReconnect={async () => {}}
      cwd="/tmp/recovery"
      onCwdChange={() => {}}
      onCreated={() => {}}
      onSendingChange={() => {}}
      onNewChat={() => {}}
      providerSnapshot={providers}
    />
  )
  try {
    const notice = await view.findByRole("alert")
    expect(notice).toHaveTextContent("Model unavailable")
    expect(within(notice).getByRole("button", { name: "Open settings" })).toBeEnabled()
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.queryByRole("button", { name: "Send" })).toBeNull()
    expect(fake.modelHints.size).toBe(0)
    expect(drafts.get(DRAFT_SESSION_ID)?.text).toBe("keep this draft")
  } finally {
    await act(() => Promise.try(() => view.unmount()))
    failure.mockRestore()
    restore()
  }
})

test.each([false, true])(
  "enterprise logout preserves unsent input with revocation delivered first: %s",
  async (revokedFirst) => {
    mockIPC(() => undefined, { shouldMockEvents: true })
    const accountModel = "gateway:finture-enterprise:company"
    let snapshot: ProviderSnapshot = {
      ...providers,
      managedProviders: [
        {
          id: "finture-enterprise",
          name: "Enterprise",
          baseUrl: "https://gateway.example",
          models: [{ api_id: "company", label: "Company" }]
        }
      ]
    }
    const env = await environment(false, (model, purpose) =>
      Promise.resolve(resolveSessionModel(model, snapshot, purpose))
    )
    env.fake.gateways.set("finture-enterprise", {
      providerId: "openai",
      apiType: "openai",
      baseUrl: "https://gateway.example",
      _meta: { codex: { id: "finture-enterprise", name: "Enterprise" }, alwith: { models: [{ id: accountModel }] } }
    })
    env.real.setModelSelections({ main: accountModel, chat: null })
    let selected: string | null = null
    const onCreated = (id: string) => {
      selected = id
    }
    const ui = () => (
      <DraftChat
        owner="main"
        cwd="/tmp/enterprise-logout"
        onCwdChange={() => {}}
        onCreated={onCreated}
        onSendingChange={() => {}}
        onNewChat={() => {}}
        providerSnapshot={snapshot}
      />
    )
    const view = render(ui())
    try {
      await waitFor(() => expect(selected).not.toBeNull())
      const previous = must<string>(selected, "enterprise draft")
      await act(() =>
        Promise.try(() => {
          fireEvent.input(view.getByRole("textbox"), { target: { value: "keep my input after logout" } })
          fireEvent.keyUp(view.getByRole("textbox"), { key: "t" })
        })
      )
      snapshot = { ...providers, revision: 2, appliedRevision: 2 }
      env.fake.gateways.delete("finture-enterprise")
      if (revokedFirst) await act(() => Promise.try(() => env.real.markAccountModelsUnavailable([previous])))
      view.rerender(ui())
      await waitFor(() => expect(selected).not.toBe(previous))
      await waitFor(() => expect(view.getByRole("button", { name: "Send" })).not.toBeDisabled())
      const replacement = must<string>(selected, "native replacement")
      expect(env.fake.modelHints.get(replacement)).toBeNull()
      expect(env.fake.deleted.has(previous)).toBe(true)
      expect((view.getByRole("textbox") as HTMLTextAreaElement).value).toBe("keep my input after logout")
      expect(view.queryByText(/selected ALwith account model is unavailable/i)).toBeNull()
      expect(env.real.state.sessionList).toEqual([])
    } finally {
      await act(() => Promise.try(() => view.unmount()))
      env.restore()
      clearMocks()
    }
  }
)

test("project drafts keep the selected project at the default directory across remounts", async () => {
  const env = await environment()
  const cwd = projectContext().chatDirectory
  const props = {
    owner: "main" as const,
    cwd,
    onCwdChange: () => {},
    onCreated: () => {},
    onSendingChange: () => {},
    onNewChat: () => {},
    providerSnapshot: providers
  }
  let view = render(<DraftChat {...props} projectId="alwith-project" />)
  try {
    await waitFor(() => expect(env.fake.opened).toHaveLength(1))
    expect(env.fake.opened[0]?.meta).toMatchObject({ codex: { projectId: "alwith-project" } })
    await waitFor(() => expect(Object.values(env.real.state.draftProjectIds)).toEqual(["alwith-project"]))
    const id = Object.keys(env.real.state.draftSessions)[0]
    view.unmount()
    view = render(<DraftChat {...props} />)
    await waitFor(() => expect(view.container.querySelector('[aria-busy="true"]')).toBeNull())
    expect(Object.keys(env.real.state.draftSessions)).toEqual([id])
    expect(env.fake.opened).toHaveLength(1)
    view.rerender(<DraftChat {...props} cwd={null} />)
    await waitFor(() => expect(env.fake.opened).toHaveLength(2))
    expect(env.fake.opened[1]?.meta).toMatchObject({ codex: { projectId: null } })
  } finally {
    view.unmount()
    env.restore()
  }
})

test("the floating window restores project intent before a draft session exists", async () => {
  const env = await windowEnvironment(true)
  const cwd = projectContext().chatDirectory
  env.restoreSurface({ sessionId: null, cwd, projectId: "alwith-project", draft: null })
  const view = render(<ChatWindow preferences={{ ...windowPreferences, lastProjectDirectory: null }} />)
  try {
    await waitFor(() => expect(env.fake.opened).toHaveLength(1))
    expect(env.fake.opened[0]?.meta).toMatchObject({ codex: { projectId: "alwith-project" } })
    await waitFor(() => expect(env.ready()).toBe(true))
    const id = Object.keys(env.real.state.draftSessions)[0]
    let transfer: chatWindow.ChatTransfer | null = null
    await act(async () => {
      transfer = await env.release(id)
    })
    expect(transfer).toMatchObject({ sessionId: id, cwd, projectId: "alwith-project" })
  } finally {
    await act(() => Promise.resolve(view.unmount()))
    env.restore()
  }
})

test.each(["reconnect", "select", "new revocation"] as const)("enterprise relogin recovery: %s", async (action) => {
  mockIPC(() => undefined, { shouldMockEvents: true })
  const provider = {
    id: "custom_alwith_enterprise_test",
    name: "Enterprise",
    baseUrl: "https://gateway.example.test",
    models: [
      { api_id: "replacement", label: "Company Replacement" },
      { api_id: "original", label: "Company Original" }
    ]
  }
  const original = gatewayModelId(provider.id, "original")
  const replacement = gatewayModelId(provider.id, "replacement")
  const runtimeId = original.split(":")[1]
  const gateway = {
    providerId: "openai",
    apiType: "openai",
    baseUrl: provider.baseUrl,
    _meta: { codex: { id: runtimeId, mode: "catalog" }, alwith: { models: [{ id: original }, { id: replacement }] } }
  }
  let snapshot = { ...providers, managedProviders: [provider] }
  const env = await environment(
    false,
    (model, purpose) => Promise.resolve(resolveSessionModel(model, snapshot, purpose)),
    DesktopCodexClient
  )
  const real = env.real as DesktopCodexClient
  const id = "enterprise-history"
  const revoked = { sessionId: id, model: original, revision: "7" }
  const command = env.port.acpRequest.bind(env.port)
  const open = vi.spyOn(client, "open").mockImplementation((...args) => real.open(...args))
  const resume = vi.spyOn(client, "resumeModel").mockImplementation((...args) => real.resumeModel(...args))
  const read = vi.spyOn(providersPort, "read").mockImplementation(() => Promise.resolve(snapshot))
  const subscribe = vi.spyOn(providersPort, "onChanged").mockResolvedValue(() => {})
  env.fake.persistedModels.set(id, original)
  env.fake.gateways.set(runtimeId, gateway)
  function Conversation() {
    const session = useSession(id)
    return session && <ChatView session={session} onNewChat={() => {}} onDeleted={() => {}} />
  }
  const view = render(<Conversation />)
  try {
    await act(async () => {
      await real.connect()
      await real.open(id, "/tmp/enterprise-history")
    })
    expect(real.session(id).attached).toBe(true)
    await act(() => {
      snapshot = { ...snapshot, managedProviders: [] }
      env.fake.gateways.delete(runtimeId)
      real.observeEnterpriseRevocations([revoked])
      snapshot = { ...snapshot, managedProviders: [provider] }
      env.fake.gateways.set(runtimeId, gateway)
      return Promise.resolve()
    })
    expect(real.session(id).attached).toBe(false)
    vi.spyOn(env.port, "acpRequest").mockImplementation((async (...args) => {
      const response = await command(...args)
      if (args[1] !== "session/resume") return response
      real.observeEnterpriseRevocations([action === "new revocation" ? { ...revoked, revision: "8" } : revoked])
      return { ...(response as object), _meta: { alwith: { enterpriseAuthorizationRevision: "7" } } }
    }) as typeof env.port.acpRequest)
    if (action === "select") {
      const trigger = await view.findByTestId("model-trigger")
      await waitFor(() => expect(trigger).toBeEnabled())
      fireEvent.click(trigger)
      fireEvent.click(await view.findByRole("menuitemradio", { name: "Company Replacement" }))
      await waitFor(() => expect(resume).toHaveBeenCalledWith(id, replacement))
      await waitFor(() => expect(real.session(id).attached).toBe(true))
      expect(env.fake.modelHints.get(id)).toBe(replacement)
    } else if (action === "new revocation") {
      await act(async () => {
        await expect(real.open(id, "/tmp/enterprise-history")).rejects.toThrow("model connection is unavailable")
      })
      expect(real.session(id).attached).toBe(false)
      expect(real.state.modelRecovery[id]).toBe(true)
      return
    } else {
      await act(async () => {
        await real.open(id, "/tmp/enterprise-history")
      })
      expect(env.fake.modelHints.get(id)).toBe(original)
    }
    await act(() => Promise.resolve(real.observeEnterpriseRevocations([revoked])))
    expect(real.session(id)).toMatchObject({ id, attached: true, readOnly: false })
    expect(real.state.modelRecovery[id]).toBeUndefined()
    expect(real.session(id).items.length).toBeGreaterThan(0)
    expect(env.fake.deleted.size).toBe(0)
    await act(async () => {
      await real.prompt(id, [{ type: "text", text: "Continue the original conversation" }])
    })
  } finally {
    view.unmount()
    open.mockRestore()
    resume.mockRestore()
    read.mockRestore()
    subscribe.mockRestore()
    env.restore()
    clearMocks()
  }
})

test.each(["creation", "authentication"] as const)(
  "main draft hides an empty input after %s failure",
  async (reason) => {
    const env = await environment()
    const failure = vi
      .spyOn(client, "prepareDraft")
      .mockRejectedValueOnce(
        reason === "authentication"
          ? Object.assign(new Error("Authentication required"), { code: -32000 })
          : new Error("session/new: invalid configuration")
      )
    const view = render(
      <DraftChat
        owner="main"
        onReconnect={async () => {}}
        cwd="/tmp/empty"
        onCwdChange={() => {}}
        onCreated={() => {}}
        onSendingChange={() => {}}
        onNewChat={() => {}}
        providerSnapshot={providers}
      />
    )
    try {
      const alert = await view.findByRole("alert")
      expect(view.queryByRole("textbox")).toBeNull()
      expect(
        within(alert).getByRole("button", { name: reason === "authentication" ? "Open settings" : "Retry" })
      ).toBeEnabled()
    } finally {
      view.unmount()
      failure.mockRestore()
      env.restore()
    }
  }
)

test.each(
  (["offline", "disconnected", "stopped", "restore", "locked", "provider", "model"] as const).flatMap((kind) =>
    ["", "unsent"].map((text) => [kind, text] as const)
  )
)("main conversation hides the composer for %s and restores input '%s' on recovery", async (kind, text) => {
  const env = await environment()
  const subscribe = vi.spyOn(providersPort, "onChanged").mockResolvedValue(() => {})
  const id = "recovery-" + kind
  if (text) importDraft(id, { text, mentions: [], attachments: [], modelId: null })
  const locked = kind === "locked" || kind === "provider"
  const session = { ...createSession(id, "/tmp/project"), readOnly: locked }
  const reconnect = vi.fn(async () => {})
  client.store.setState({
    connection: kind === "offline" ? "failed" : kind === "disconnected" ? "disconnected" : "ready",
    sessions: { [id]: session },
    nativeModels: [{ id: "test-model", label: "Test model" }],
    providerBlocks: kind === "provider" ? { [id]: { provider: "old", policy: true } } : {},
    modelRecovery: kind === "model" ? { [id]: true } : {}
  })
  const view = render(
    <ChatView
      session={session}
      onReconnect={reconnect}
      restoreError={kind === "restore" ? "restore error" : null}
      onNewChat={() => {}}
      onDeleted={() => {}}
    />
  )
  try {
    expect(view.queryByRole("textbox")).toBeNull()
    expect(view.queryByRole("button", { name: "Send" })).toBeNull()
    expect(drafts.get(id)?.text ?? "").toBe(text)
    if (locked) {
      const card = must(view.container.querySelector<HTMLElement>("[data-readonly-composer]"), "locked footer")
      if (kind === "provider") {
        expect(await within(card).findByRole("button", { name: "Open settings" })).toBeEnabled()
        expect(card).toHaveTextContent("Provider unavailable")
      } else {
        expect(card).toHaveTextContent("Open in another app")
        expect(within(card).getByRole("button", { name: "Retry" })).toBeEnabled()
      }
    } else if (kind === "model") {
      const notice = must(view.container.querySelector<HTMLElement>("[data-session-notice]"), "model footer")
      expect(notice).toHaveTextContent("Model unavailable")
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      const resume = vi
        .spyOn(client, "resumeModel")
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
      const show = (next: Session) =>
        view.rerender(<ChatView session={next} onReconnect={reconnect} onNewChat={() => {}} onDeleted={() => {}} />)
      try {
        show({ ...session, restoring: true })
        expect(view.queryByRole("textbox")).toBeNull()
        expect(view.getByText("Switching models…")).toBeVisible()
        show(session)
        fireEvent.click(view.getByRole("button", { name: "Switch model" }))
        fireEvent.click(await view.findByRole("menuitemradio", { name: "Test model" }))
        show({ ...session, restoring: true })
        expect(view.getByRole("status")).toHaveTextContent("Test model")
        expect(view.queryByRole("textbox")).toBeNull()
        show(session)
        first.reject(new Error("Provider rejected selection"))
        await view.findByText("Couldn’t switch models")
        expect(view.queryByRole("textbox")).toBeNull()
        expect(view.queryByRole("button", { name: "Send" })).toBeNull()
        expect(resume).toHaveBeenCalledWith(id, "test-model")
        expect(view.queryByText("Provider rejected selection")).toBeNull()
        fireEvent.click(view.getByRole("button", { name: "Details" }))
        expect(view.getByText("Provider rejected selection")).toBeInTheDocument()
        fireEvent.click(view.getByRole("button", { name: "Switch model" }))
        fireEvent.click(await view.findByRole("menuitemradio", { name: "Test model" }))
        show({ ...session, attached: true })
        expect(view.queryByRole("textbox")).toBeNull()
        expect(view.getByText("Switching models…")).toBeVisible()
        await act(async () => {
          client.store.setState({ modelRecovery: {} })
          second.resolve()
          await second.promise
        })
        expect(await view.findByRole("textbox")).toHaveValue(text)
      } finally {
        resume.mockRestore()
      }
    } else {
      const notice = must(view.container.querySelector<HTMLElement>("[data-session-notice]"), "recovery notice")
      if (kind === "offline" || kind === "disconnected") {
        await act(() => Promise.try(() => fireEvent.click(within(notice).getByRole("button", { name: "Reconnect" }))))
        expect(reconnect).toHaveBeenCalledTimes(1)
      }
      if (kind === "restore") expect(notice).toHaveTextContent("Couldn’t restore conversation")
      if (kind === "stopped") expect(notice).toHaveTextContent("Open again")
    }
    view.rerender(
      <ChatView
        session={{ ...session, attached: true, readOnly: false }}
        onReconnect={reconnect}
        onNewChat={() => {}}
        onDeleted={() => {}}
      />
    )
    act(() => {
      client.store.setState({ connection: "ready", modelRecovery: {}, providerBlocks: {} })
    })
    expect(await view.findByRole("textbox")).toHaveValue(text)
  } finally {
    view.unmount()
    drafts.delete(id)
    subscribe.mockRestore()
    env.restore()
  }
})
