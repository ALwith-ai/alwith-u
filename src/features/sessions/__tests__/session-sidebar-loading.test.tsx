import { afterEach, expect, test, vi } from "bun:test"

import { projectContext } from "@alwith/module-chat/testing"
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react"

import { SidebarProvider } from "@/components/ui/sidebar"
import { useBrowserQuickChat } from "@/features/browser/quick-chat-state"
import { useMobileSessionOrigins } from "@/features/mobile/session-origins"
import { must } from "@/lib/__tests__/must"
import { client } from "@/lib/client"
import { initI18n } from "@/lib/i18n"

import { SessionSidebar } from "../session-sidebar"
import { useSessionsUiStore } from "../store"

await initI18n("en")

const originalState = client.state
afterEach(async () => {
  await act(async () => {
    cleanup()
    client.store.setState(originalState, true)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})

function showSidebar(
  onNewProjectChat: (cwd: string | null, collectionId?: string, projectId?: string) => void = () => {},
  onSelect = vi.fn()
) {
  return render(
    <SidebarProvider>
      <SessionSidebar
        screen="main"
        leadingPage="plugins"
        selectedId={null}
        onSelect={onSelect}
        onNewChat={() => {}}
        onNewProjectChat={onNewProjectChat}
        onSearch={() => {}}
        onOpenWindow={() => {}}
        onOpenSettings={() => {}}
        onOpenPlugins={() => {}}
        onSwitchScreen={() => {}}
      />
    </SidebarProvider>
  )
}

test("chat history opens the current browser conversation in its own surface", () => {
  const originalUi = useSessionsUiStore.getState()
  const originalBrowser = useBrowserQuickChat.getState()
  const context = projectContext()
  const browserRow = {
    sessionId: "browser",
    cwd: context.chatDirectory,
    title: "Browser remark",
    updatedAt: null,
    archived: false
  }
  const historicalRow = { ...browserRow, sessionId: "earlier", title: "Earlier remark" }
  try {
    client.store.setState({
      sessionListLoaded: true,
      projectContext: context,
      sessionList: [browserRow, historicalRow]
    })
    useSessionsUiStore.setState({ view: "sessions", projectOpen: new Map([["quick-chats", true]]) })
    useBrowserQuickChat.setState({ sessionId: browserRow.sessionId, cwd: browserRow.cwd, visible: false })
    const onSelect = vi.fn()
    const view = showSidebar(undefined, onSelect)
    fireEvent.click(view.getByText("Browser remark"))
    expect(useBrowserQuickChat.getState().revealSessionId).toBe(browserRow.sessionId)
    expect(onSelect).not.toHaveBeenCalled()

    fireEvent.click(view.getByText("Earlier remark"))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(historicalRow)
  } finally {
    useSessionsUiStore.setState(originalUi, true)
    useBrowserQuickChat.setState(originalBrowser, true)
  }
})

test("empty quick chats stays first and collapsed with a project hover card", () => {
  client.store.setState({ sessionListLoaded: true, projectContext: projectContext(), sessionList: [] })
  const view = showSidebar()
  const quick = view.getByRole("button", { name: "Quick chats" })
  expect(quick).toHaveAttribute("aria-expanded", "false")
  expect(quick.closest('[data-slot="popover-trigger"]')).not.toBeNull()
  expect(
    view
      .getAllByRole("button")
      .find(
        (button) =>
          button.hasAttribute("aria-expanded") &&
          !button.matches("[data-slot=dropdown-menu-trigger]") &&
          button.closest(".session-list-content")
      )
  ).toBe(quick)
})

test("double clicking Chats collapses groups and restores quick chats plus five projects", () => {
  const originalUi = useSessionsUiStore.getState()
  try {
    client.store.setState({
      sessionListLoaded: true,
      projectContext: projectContext(),
      sessionList: Array.from({ length: 8 }, (_, index) => ({
        sessionId: `project-chat-${index}`,
        cwd: `/tmp/project-${index}`,
        title: `Chat ${index}`,
        updatedAt: null,
        archived: false
      }))
    })
    useSessionsUiStore.setState({
      view: "sessions",
      projectOpen: new Map([
        ["quick-chats", true],
        ["/tmp/project-0", true]
      ])
    })
    const view = showSidebar()
    expect(view.getByRole("button", { name: "Quick chats" })).toHaveAttribute("aria-expanded", "true")
    expect(view.getAllByRole("button", { name: /^project-\d$/ })).toHaveLength(5)
    fireEvent.click(view.getByRole("button", { name: "Show all" }))
    expect(view.getAllByRole("button", { name: /^project-\d$/ })).toHaveLength(8)
    fireEvent.doubleClick(view.getByRole("tab", { name: "Chats" }))
    expect(view.getByRole("button", { name: "Quick chats" })).toHaveAttribute("aria-expanded", "false")
    expect(view.getAllByRole("button", { name: /^project-\d$/ })).toHaveLength(5)
    expect(view.getByRole("button", { name: "project-0" })).toHaveAttribute("aria-expanded", "false")
    expect(view.queryByRole("button", { name: "project-5" })).toBeNull()
    expect(view.getByRole("button", { name: "Show all" })).toBeDefined()
    expect(useSessionsUiStore.getState().projectOpen.size).toBe(0)
    expect(useSessionsUiStore.getState().view).toBe("sessions")
  } finally {
    useSessionsUiStore.setState(originalUi, true)
  }
})

test("group expansion, load more and collapse update the scrollbar without scrolling or resizing the viewport", async () => {
  const originalUi = useSessionsUiStore.getState()
  const observers = new Map<ResizeObserverCallback, Set<Element>>()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private elements = new Set<Element>()
      private callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
        observers.set(callback, this.elements)
      }
      observe(element: Element) {
        this.elements.add(element)
      }
      unobserve(element: Element) {
        this.elements.delete(element)
      }
      disconnect() {
        observers.delete(this.callback)
      }
    }
  )
  try {
    useSessionsUiStore.setState({ projectOpen: new Map(), revealed: new Map() })
    client.store.setState({
      sessionListLoaded: true,
      projectContext: projectContext(),
      sessionListError: null,
      sessionList: Array.from({ length: 205 }, (_, index) => ({
        sessionId: String(index),
        cwd: "/project",
        title: `Chat ${index}`,
        updatedAt: null,
        archived: false
      }))
    })
    const view = showSidebar()
    const viewport = must(
      view.container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]'),
      "the scroll viewport"
    )
    const content = must(viewport.firstElementChild, "the viewport content")
    let contentHeight = 100
    Object.defineProperties(viewport, {
      clientHeight: { value: 320 },
      clientWidth: { value: 240 },
      scrollWidth: { value: 240 },
      scrollHeight: { get: () => contentHeight }
    })
    const deliverResize = async (target: Element) => {
      await act(async () => {
        for (const [callback, elements] of observers) {
          if (elements.has(target)) callback([], {} as ResizeObserver)
        }
        await new Promise((resolve) => requestAnimationFrame(resolve))
      })
    }
    // Deliver initial measurements, as the browser does when observation starts.
    await deliverResize(viewport)
    await deliverResize(content)
    expect(view.container.querySelector('[data-slot="scroll-area-scrollbar"]')).toBeNull()

    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "project" }))))
    contentHeight = 3300
    await deliverResize(content)
    const scrollbar = must(
      view.container.querySelector<HTMLElement>('[data-slot="scroll-area-scrollbar"]'),
      "the scrollbar"
    )
    Object.defineProperty(scrollbar, "offsetHeight", { value: 320 })
    await deliverResize(content)
    const expandedThumb = Number.parseFloat(scrollbar.style.getPropertyValue("--scroll-area-thumb-height"))
    expect(expandedThumb).toBeGreaterThan(20)

    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Show all" }))))
    contentHeight = 6500
    await deliverResize(content)
    expect(Number.parseFloat(scrollbar.style.getPropertyValue("--scroll-area-thumb-height"))).toBeLessThan(
      expandedThumb
    )

    await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "project" }))))
    contentHeight = 100
    await deliverResize(content)
    expect(view.container.querySelector('[data-slot="scroll-area-scrollbar"]')).toBeNull()
    expect(viewport.scrollTop).toBe(0)
  } finally {
    cleanup()
    useSessionsUiStore.setState(originalUi, true)
    vi.unstubAllGlobals()
  }
}, 20_000)

test("Chats defaults to updated time and switches to creation time without changing sessions", async () => {
  const originalUi = useSessionsUiStore.getState()
  try {
    client.store.setState({
      sessionListLoaded: true,
      projectContext: projectContext(),
      sessionList: [
        {
          sessionId: "older",
          cwd: "/project",
          title: "Older but active",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-03-01T00:00:00Z",
          archived: false
        },
        {
          sessionId: "newer",
          cwd: "/project",
          title: "Newer and quiet",
          createdAt: "2026-02-01T00:00:00Z",
          updatedAt: "2026-02-01T00:00:00Z",
          archived: false
        }
      ]
    })
    useSessionsUiStore.setState({ view: "sessions", projectOpen: new Map([["/project", true]]) })
    const view = showSidebar()
    const order = () =>
      [...view.container.querySelectorAll("[data-session-id]")].map((row) => row.getAttribute("data-session-id"))
    expect(order()).toEqual(["older", "newer"])
    fireEvent.click(view.getByRole("button", { name: "Filter" }))
    expect(await view.findByRole("menuitemradio", { name: "Sort by update time" })).toHaveAttribute(
      "aria-checked",
      "true"
    )
    fireEvent.click(view.getByRole("menuitemradio", { name: "Sort by creation time" }))
    expect(order()).toEqual(["newer", "older"])
    expect(view.getByRole("menuitemradio", { name: "Sort by creation time" })).toHaveAttribute("aria-checked", "true")
    fireEvent.click(await view.findByRole("menuitemradio", { name: "Sort by update time" }))
    await waitFor(() => expect(order()).toEqual(["older", "newer"]))
  } finally {
    useSessionsUiStore.setState(originalUi, true)
  }
})

test("group order follows the selected timestamp while quick chats stays first", async () => {
  const originalUi = useSessionsUiStore.getState()
  const context = projectContext()
  const rows = [
    {
      sessionId: "quick",
      cwd: context.chatDirectory,
      title: "Quick",
      createdAt: "2020-01-01T00:00:00Z",
      updatedAt: "2020-01-01T00:00:00Z",
      archived: false
    },
    {
      sessionId: "a-active",
      cwd: "/alpha",
      title: "Old active",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-06-01T00:00:00Z",
      archived: false
    },
    {
      sessionId: "a-new",
      cwd: "/alpha",
      title: "New quiet",
      createdAt: "2026-03-01T00:00:00Z",
      updatedAt: "2026-03-01T00:00:00Z",
      archived: false
    },
    {
      sessionId: "b-new",
      cwd: "/beta",
      title: "Newest",
      createdAt: "2026-05-01T00:00:00Z",
      updatedAt: "2026-05-01T00:00:00Z",
      archived: false
    },
    {
      sessionId: "unknown",
      cwd: "/unknown",
      title: "Unknown creation",
      createdAt: null,
      updatedAt: "2026-02-01T00:00:00Z",
      archived: false
    }
  ]
  try {
    client.store.setState({ sessionListLoaded: true, projectContext: context, sessionList: rows })
    useSessionsUiStore.setState({ view: "sessions" })
    const view = showSidebar()
    for (const name of ["Quick chats", "alpha", "beta", "unknown"]) fireEvent.click(view.getByRole("button", { name }))
    const order = () =>
      [...view.container.querySelectorAll("[data-session-id]")].map((row) => row.getAttribute("data-session-id"))
    expect(order()).toEqual(["quick", "a-active", "a-new", "b-new", "unknown"])
    fireEvent.click(view.getByRole("button", { name: "Filter" }))
    fireEvent.click(await view.findByRole("menuitemradio", { name: "Sort by creation time" }))
    expect(order()).toEqual(["quick", "b-new", "a-new", "a-active", "unknown"])
    await act(() => {
      client.store.setState({
        sessionList: rows.map((row) =>
          row.sessionId === "a-active" ? { ...row, updatedAt: "2026-07-01T00:00:00Z" } : row
        )
      })
      return Promise.resolve()
    })
    expect(order()).toEqual(["quick", "b-new", "a-new", "a-active", "unknown"])
    fireEvent.click(view.getByRole("menuitemradio", { name: "Sort by update time" }))
    expect(order()).toEqual(["quick", "a-active", "a-new", "b-new", "unknown"])
  } finally {
    useSessionsUiStore.setState(originalUi, true)
  }
})

function hoverProject(header: HTMLElement): void {
  const trigger = must(header.closest('[data-slot="popover-trigger"]'), "project hover trigger")
  fireEvent.pointerEnter(trigger, { pointerType: "mouse" })
  fireEvent.mouseEnter(trigger)
  fireEvent.mouseMove(trigger)
}

test("project hover previews and new chat keep identity when the directory is also used by quick chats", async () => {
  const context = projectContext()
  context.projects = [
    {
      id: "alwith-project",
      name: "ALwith",
      roots: [{ path: context.chatDirectory }],
      metadata: {},
      createdAt: 0,
      updatedAt: 0,
      recencyAt: null
    }
  ]
  client.store.setState({
    connection: "ready",
    sessionListLoaded: true,
    projectContext: context,
    sessionList: [
      {
        sessionId: "quick",
        cwd: context.chatDirectory,
        projectId: null,
        title: "Quick conversation",
        updatedAt: null,
        archived: false
      },
      {
        sessionId: "project",
        cwd: context.chatDirectory,
        projectId: "alwith-project",
        title: "Project conversation",
        updatedAt: null,
        archived: false
      }
    ]
  })
  const created = vi.fn()
  const view = showSidebar(created)
  const header = view.getByRole("button", { name: "ALwith" })
  hoverProject(header)
  await waitFor(() => expect(view.getByRole("button", { name: "Project conversation" })).toBeVisible())
  expect(view.queryByRole("button", { name: "Quick conversation" })).toBeNull()
  fireEvent.click(view.getAllByRole("button", { name: "New chat" }).at(-1)!)
  expect(created).toHaveBeenCalledWith(context.chatDirectory, undefined, "alwith-project")
})

test.each([
  { home: "/Users/alex", root: "/Users/alex/Documents/ALwithPocket/" },
  { home: "C:\\Users\\Alex\\", root: "\\\\?\\c:\\users\\ALEX\\documents\\alwithpocket\\" },
  { home: "\\\\server\\share\\Alex", root: "\\\\?\\UNC\\server\\share\\alex\\Documents\\ALwithPocket" }
])("groups only the Pocket root under Mobile chats for $home", async ({ home, root }) => {
  const original = useSessionsUiStore.getState()
  const context = { ...projectContext(), homeDirectory: home }
  const pocket = `${home.replace(/[/\\]+$/, "")}/Documents/ALwithPocket`
  const mobile = {
    sessionId: "phone-created",
    cwd: pocket,
    title: "Created on phone",
    updatedAt: null,
    archived: false
  }
  const desktop = {
    ...mobile,
    sessionId: "desktop-created",
    title: "Created on desktop",
    cwd: root,
    projectId: "shared"
  }
  const child = {
    ...mobile,
    sessionId: "child",
    title: "Nested chat",
    cwd: `${pocket}/work/notes`,
    projectId: "shared"
  }
  const outside = { ...mobile, sessionId: "outside", title: "Other chat", cwd: `${pocket}-backup` }
  const quick = { ...mobile, sessionId: "quick-created", cwd: context.chatDirectory, title: "Quick chat" }
  try {
    useSessionsUiStore.setState({ view: "sessions", projectOpen: new Map([["mobile-chats", true]]) })
    client.store.setState({
      sessionListLoaded: true,
      projectContext: context,
      sessionList: [desktop, quick, mobile, child, outside]
    })
    const created = vi.fn()
    const view = showSidebar(created)
    const quickHeader = view.getByRole("button", { name: "Quick chats" })
    const mobileHeader = view.getByRole("button", { name: "Mobile chats" })
    expect(quickHeader.compareDocumentPosition(mobileHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(view.queryByRole("button", { name: "ALwithPocket" })).toBeNull()
    for (const row of [mobile, desktop]) expect(view.getByText(row.title)).toBeVisible()
    expect(view.getByRole("button", { name: "ALwithPocket-backup" })).toBeVisible()
    expect(view.queryByText(child.title)).toBeNull()

    // Loading phone metadata must not change group membership.
    act(() => useMobileSessionOrigins.setState({ ids: new Set([mobile.sessionId]) }))
    fireEvent.click(mobileHeader)
    for (const row of [mobile, desktop]) expect(view.queryByText(row.title)).toBeNull()
    hoverProject(mobileHeader)
    await waitFor(() => expect(view.getByRole("button", { name: mobile.title })).toBeVisible())
    expect(view.getByRole("button", { name: desktop.title })).toBeVisible()
    expect(view.queryByText(child.title)).toBeNull()
    expect(view.getByRole("button", { name: "Open project folder" })).toHaveTextContent(root)
    fireEvent.click(view.getAllByRole("button", { name: "New chat" }).at(-1)!)
    expect(created).toHaveBeenCalledExactlyOnceWith(root)
    await waitFor(() => expect(view.queryByText(desktop.title)).toBeNull())

    hoverProject(view.getByRole("button", { name: "shared" }))
    await waitFor(() => expect(view.getByRole("button", { name: child.title })).toBeVisible())
    expect(view.queryByText(desktop.title)).toBeNull()
  } finally {
    useMobileSessionOrigins.setState({ ids: new Set() })
    useSessionsUiStore.setState(original, true)
  }
})
