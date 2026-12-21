import { afterEach, beforeEach, expect, test, vi } from "bun:test"

import type { PluginMarketplaceEntry, PluginSummary, SkillMetadata } from "@alwith/module-chat/client"
import { createPluginCatalogStore, type PluginCatalogPage } from "@alwith/module-chat/plugins"
import { fakeProjectContext, projectContext } from "@alwith/module-chat/testing"
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react"
import { useState } from "react"

import { must } from "@/lib/__tests__/must"
import { client } from "@/lib/client"
import * as clipboard from "@/lib/clipboard"
import i18n, { initI18n } from "@/lib/i18n"

import { pluginsStore } from "../instance"
import { PluginDetailPage } from "../plugin-detail-page"
import { PluginsPage } from "../plugins-page"

await vi.mock("@/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }))

const initialState = pluginsStore.getState()
const initialAppState = client.state

beforeEach(async () => {
  await initI18n("en")
  pluginsStore.setState(
    {
      ...initialState,
      refresh: async () => {},
      discoverSkillProjects: async () => {},
      catalog: createPluginCatalogStore({
        identity: () => Promise.resolve("account"),
        catalogPlugins: () => Promise.resolve({ data: [], nextCursor: null }),
        searchPlugins: () => Promise.resolve({ data: [], nextCursor: null })
      })
    },
    true
  )
  client.store.setState({
    connection: "ready",
    agent: {
      info: { name: "test", version: "1" },
      protocolVersion: 2,
      capabilities: { _meta: { codex: { plugins: true, skills: true } } }
    }
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  pluginsStore.setState(initialState, true)
  client.store.setState(initialAppState, true)
})

test("until Codex is connected the catalogs are loading, not empty", () => {
  client.store.setState({ connection: "connecting", agent: null })
  const view = render(<PluginsPage cwd={null} active />)
  expect(view.queryByText("No plugins found")).toBeNull()
  expect(view.queryByText("No plugins installed")).toBeNull()
  expect(view.queryByText("No skills found")).toBeNull()
})

test("a hidden catalog does not rescan history on unrelated state changes or parent renders", () => {
  let reads = 0
  client.store.setState({
    projectContext: projectContext(),
    sessionList: Array.from({ length: 100 }, (_, index) => ({
      sessionId: `history-${index}`,
      get cwd() {
        reads++
        return "/work/project"
      },
      title: null,
      updatedAt: null,
      archived: false
    }))
  })
  const view = render(<PluginsPage cwd="/work/project" active={false} />)
  reads = 0
  act(() => client.store.setState({ runStates: { ...client.state.runStates } }))
  view.rerender(<PluginsPage cwd="/work/project" active={false} />)
  expect(reads).toBe(0)
})

function plugin(id: string, installed = false): PluginSummary {
  return {
    id,
    name: id,
    remotePluginId: null,
    version: "1.0.0",
    localVersion: null,
    source: { type: "remote" },
    installed,
    installedAt: null,
    enabled: installed,
    installPolicy: "AVAILABLE",
    availability: "AVAILABLE",
    authPolicy: "ON_USE",
    shareContext: null,
    installPolicySource: null,
    mustShowInstallationInterstitial: false,
    disabledReason: null,
    eligiblePlanTypes: [],
    interface: null,
    keywords: []
  }
}

test.each([
  ["openai-curated-remote", "https://example.com/plugins/share/example", "https://example.com/plugins/share/example"],
  ["openai-primary-runtime", null, "https://chatgpt.com/plugins/share/example@openai-primary-runtime"]
])("copies the %s plugin share link without installing", async (name, shareUrl, expectedUrl) => {
  const summary = { ...plugin(`example@${name}`), name: "example" }
  const entry = { plugin: summary, marketplace: { name, path: null, interface: null, plugins: [] } }
  const copy = vi.spyOn(clipboard, "copyText").mockResolvedValue()
  const install = vi.fn()
  const readPlugin = vi.fn(() =>
    Promise.resolve({
      summary,
      marketplaceName: name,
      marketplacePath: null,
      shareUrl,
      description: null,
      onboardingSkill: null,
      appTemplates: [],
      skills: [],
      mcpServers: [],
      apps: [],
      hooks: [],
      scheduledTasks: null
    })
  )
  pluginsStore.setState({ install, readPlugin })
  const view = render(<PluginDetailPage entry={entry} onCatalog={() => {}} />)
  await waitFor(() => expect(view.queryByRole("status")).toBeNull())
  fireEvent.click(view.getByRole("button", { name: "More actions" }))
  fireEvent.click(await view.findByRole("menuitem", { name: "Copy link" }))
  expect(copy).toHaveBeenCalledWith(expectedUrl)
  expect(install).not.toHaveBeenCalled()
})

test("plugin details show app and skill dialogs, a static MCP list, and at most five skills before expansion", async () => {
  const target: PluginSummary = {
    ...plugin("documents@local"),
    keywords: ["office-suite"],
    interface: {
      displayName: "Documents",
      shortDescription: "Create documents",
      longDescription: "Create documents",
      developerName: "Example team",
      category: "Productivity",
      capabilities: ["Edit"],
      websiteUrl: "https://example.com",
      privacyPolicyUrl: "https://example.com/privacy",
      termsOfServiceUrl: "https://example.com/terms",
      defaultPrompt: ["Draft a brief"],
      brandColor: null,
      composerIcon: null,
      composerIconUrl: null,
      logo: null,
      logoDark: null,
      logoUrl: null,
      logoUrlDark: null,
      screenshots: [],
      screenshotUrls: []
    }
  }
  const entry = { plugin: target, marketplace: { name: "local", path: "/local", interface: null, plugins: [] } }
  const readAppTools = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce([
      { name: "write_note", description: "Create a note.", isReadOnly: false },
      { name: "read_note", description: "Read a note.", isReadOnly: true }
    ])
  pluginsStore.setState({
    readAppTools,
    readPlugin: () =>
      Promise.resolve({
        summary: target,
        marketplaceName: "local",
        marketplacePath: "/local",
        shareUrl: null,
        description: null,
        onboardingSkill: null,
        appTemplates: [],
        mcpServers: ["documents-mcp"],
        apps: [
          {
            id: "notes",
            name: "Notes",
            description: "Access your notes.",
            installUrl: "https://example.com/connect",
            category: "Workspace"
          }
        ],
        hooks: [],
        scheduledTasks: null,
        skills: Array.from({ length: 6 }, (_, index) => ({
          name: `Skill ${index + 1}`,
          description: `Description ${index + 1}`,
          shortDescription: null,
          interface: null,
          path: null,
          enabled: true
        }))
      })
  })
  const view = render(<PluginDetailPage entry={entry} onCatalog={() => {}} />)
  expect(view.getByText("Example team · Create documents")).toBeVisible()
  expect(view.queryByText(/^Create documents$/)).toBeNull()
  const information = within(view.getByRole("region", { name: "Information" }))
  expect(information.getByText("Productivity")).toBeVisible()
  expect(information.getByText("Edit")).toBeVisible()
  expect(information.getAllByRole("term").map((term) => term.textContent)).toEqual([
    "Capabilities",
    "Developer",
    "Category",
    "Version",
    "Website",
    "Privacy Policy",
    "Terms of Service"
  ])
  expect(information.queryByText("office-suite")).toBeNull()
  expect(information.getByRole("button", { name: "Website" }).textContent).toBe("")
  fireEvent.click(await view.findByRole("button", { name: /Notes/ }))
  const app = await view.findByRole("dialog", { name: "Notes App" })
  expect(readAppTools).toHaveBeenCalledWith("notes")
  expect(await within(app).findByRole("alert")).toHaveTextContent("Could not load app tools.")
  expect(within(app).getByRole("button", { name: "Connect" })).toBeVisible()
  fireEvent.click(within(app).getByRole("button", { name: "Retry" }))
  expect(await within(app).findByText("Create a note.")).toBeVisible()
  expect(within(app).getByText("Read a note.")).toBeVisible()
  fireEvent.click(within(app).getByRole("button", { name: "Write 1" }))
  expect(within(app).getByRole("button", { name: "Write 1" })).toHaveAttribute("aria-expanded", "false")
  fireEvent.keyDown(app, { key: "Escape" })

  const mcp = within(view.getByRole("region", { name: "MCP servers" }))
  expect(mcp.getByText("documents-mcp")).toBeVisible()
  expect(mcp.queryByRole("button")).toBeNull()
  const skills = within(view.getByRole("region", { name: "Skills" }))
  expect(skills.getAllByRole("button", { name: /^Skill / })).toHaveLength(5)
  const more = skills.getByRole("button", { name: "Show 1 more" })
  expect(more).toHaveAttribute("aria-expanded", "false")
  fireEvent.click(more)
  const skill = skills.getByRole("button", { name: /^Skill 6/ })
  fireEvent.click(skill)
  const preview = await view.findByRole("dialog", { name: "Skill 6" })
  expect(within(preview).getByText("Description 6")).toBeVisible()
  fireEvent.keyDown(preview, { key: "Escape" })
  fireEvent.click(skills.getByRole("button", { name: "Show less" }))
  expect(skill).not.toBeInTheDocument()
  expect(view.queryByRole("button", { name: "Draft a brief" })).toBeNull()
})

test("the installed sidebar excludes official and policy installations but keeps disabled personal plugins", () => {
  const personal = plugin("Personal plugin", true)
  const disabled = { ...plugin("Disabled personal plugin", true), enabled: false }
  const policy: PluginSummary = { ...plugin("Policy plugin", true), installPolicy: "INSTALLED_BY_DEFAULT" }
  const implicit: PluginSummary = { ...plugin("Implicit plugin", true), installPolicySource: "IMPLICIT_CANONICAL_APP" }
  const catalog: PluginMarketplaceEntry = { name: "personal", path: "/catalog", interface: null, plugins: [] }
  pluginsStore.setState({
    installed: [
      ...[personal, disabled, policy, implicit].map((plugin) => ({ plugin, marketplace: catalog })),
      { plugin: plugin("Bundled plugin", true), marketplace: { ...catalog, name: "openai-bundled" } },
      { plugin: plugin("Runtime plugin", true), marketplace: { ...catalog, name: "openai-primary-runtime" } },
      { plugin: plugin("Official plugin", true), marketplace: { ...catalog, name: "openai-curated-remote" } }
    ]
  })
  const view = render(<PluginsPage cwd={null} active />)
  expect(view.getByRole("button", { name: "Personal plugin" })).toBeInTheDocument()
  expect(view.getByRole("button", { name: "Disabled personal plugin" })).toBeInTheDocument()
  for (const name of ["Policy plugin", "Implicit plugin", "Bundled plugin", "Runtime plugin", "Official plugin"])
    expect(view.queryByRole("button", { name })).not.toBeInTheDocument()
})

test("the public homepage waits for its own request even when an official marketplace is already cached", async () => {
  const home = Promise.withResolvers<PluginCatalogPage>()
  const browsePlugins = vi.fn(() => home.promise)
  const catalogPlugins = vi.fn(() => Promise.resolve({ data: [], nextCursor: null }))
  pluginsStore.setState({
    pluginsLoading: true,
    marketplaces: [
      { name: "openai-bundled", path: "/bundled/marketplace.json", interface: null, plugins: [plugin("Old plugin")] }
    ],
    catalog: createPluginCatalogStore({
      identity: () => Promise.resolve("account"),
      catalogPlugins,
      browsePlugins,
      searchPlugins: () => Promise.resolve({ data: [], nextCursor: null })
    })
  })
  const view = render(<PluginsPage cwd={null} active />)
  expect(view.getByRole("status", { name: "Loading plugins…" })).toBeVisible()
  await waitFor(() => expect(browsePlugins).toHaveBeenCalledOnce())
  expect(catalogPlugins).not.toHaveBeenCalled()
  expect(view.queryByRole("button", { name: "Old plugin" })).toBeNull()
  act(() => pluginsStore.setState({ marketplaces: [] }))
  await act(() =>
    Promise.resolve(
      home.resolve({
        data: [],
        nextCursor: null,
        sections: [
          {
            id: "popular",
            title: "Popular",
            slug: "popular",
            entries: [
              { plugin: plugin("Public plugin"), marketplaceName: "openai-curated-remote", marketplacePath: null }
            ]
          }
        ]
      })
    )
  )
  expect(view.getByRole("button", { name: "Popular" })).toBeVisible()
  expect(view.getByRole("button", { name: "Public plugin" })).toBeVisible()
  expect(view.queryByRole("status", { name: "Loading plugins…" })).toBeNull()
  expect(view.queryByRole("button", { name: "Old plugin" })).toBeNull()

  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  fireEvent.click(view.getByRole("button", { name: "Public" }))
  expect(view.getByRole("button", { name: "Public plugin" })).toBeVisible()
  expect(view.queryByRole("status", { name: "Loading plugins…" })).toBeNull()
  await act(async () => {})
  expect(browsePlugins).toHaveBeenCalledOnce()

  const refreshed = Promise.withResolvers<PluginCatalogPage>()
  browsePlugins.mockReturnValueOnce(refreshed.promise)
  act(() => pluginsStore.setState({ pluginsLoading: false }))
  fireEvent.click(view.getByRole("button", { name: "Refresh" }))
  expect(view.getByRole("status", { name: "Loading plugins…" })).toBeVisible()
  await waitFor(() => expect(browsePlugins).toHaveBeenCalledTimes(2))
  await act(() => Promise.resolve(refreshed.resolve({ data: [], nextCursor: null, sections: [] })))
  expect(view.queryByRole("button", { name: "Public plugin" })).toBeNull()
})

test("category breadcrumbs return to the originating results or directly to the cached catalog", async () => {
  const entry = { plugin: plugin("Design tools"), marketplaceName: "openai-curated-remote", marketplacePath: null }
  const page = { data: [entry], nextCursor: null }
  const browsePlugins = vi.fn(() =>
    Promise.resolve({
      ...page,
      sections: [{ id: "popular", slug: "popular", title: "Popular", entries: [entry] }]
    })
  )
  const categoryPlugins = vi.fn(() => Promise.resolve(page))
  const installed = plugin("Installed tool", true)
  pluginsStore.setState({
    catalog: createPluginCatalogStore({
      identity: () => Promise.resolve("account"),
      browsePlugins,
      categoryPlugins,
      catalogPlugins: () => Promise.resolve(page),
      searchPlugins: () => Promise.resolve(page)
    }),
    installed: [{ plugin: installed, marketplace: { name: "local", path: "/local", interface: null, plugins: [] } }]
  })
  const view = render(<PluginsPage cwd={null} active />)
  const breadcrumb = () => within(view.getByRole("navigation", { name: "Plugins" }))
  const currentCrumb = (title: string) => expect(breadcrumb().getByText(title)).toHaveAttribute("aria-current", "page")
  fireEvent.click(await view.findByRole("button", { name: "Popular" }))
  currentCrumb("Popular")
  const search = view.getByRole("textbox", { name: "Search plugins" })
  fireEvent.change(search, { target: { value: "design" } })
  await waitFor(() =>
    expect(categoryPlugins).toHaveBeenLastCalledWith(expect.objectContaining({ searchTerm: "design" }))
  )
  fireEvent.click(await view.findByRole("button", { name: "Design tools" }))
  currentCrumb("Design tools")
  expect(
    breadcrumb()
      .getAllByRole("button")
      .map((button) => button.textContent)
  ).toEqual(["Plugins", "Popular"])

  fireEvent.click(breadcrumb().getByRole("button", { name: "Popular" }))
  currentCrumb("Popular")
  expect(search).toHaveValue("design")
  fireEvent.click(await view.findByRole("button", { name: "Design tools" }))
  fireEvent.click(breadcrumb().getByRole("button", { name: "Plugins" }))
  expect(view.getByRole("button", { name: "Popular" })).toBeVisible()
  expect(view.queryByRole("navigation", { name: "Plugins" })).toBeNull()
  await act(async () => {})
  expect(browsePlugins).toHaveBeenCalledOnce()

  fireEvent.click(view.getByRole("button", { name: "Popular" }))
  fireEvent.click(
    within(view.getByRole("navigation", { name: "Installed" })).getByRole("button", { name: "Installed tool" })
  )
  currentCrumb("Installed tool")
  expect(
    breadcrumb()
      .getAllByRole("button")
      .map((button) => button.textContent)
  ).toEqual(["Plugins"])
})

test("public home search shows server results without directory controls or bundled plugins", async () => {
  const marketplace: PluginMarketplaceEntry = {
    name: "openai-bundled",
    path: "/bundled/marketplace.json",
    interface: { displayName: "Bundled catalog" },
    plugins: ["codex-app-tools", "unified-computer-use", "browser"].map((name) => ({
      ...plugin(`${name}@openai-bundled`, true),
      name
    }))
  }
  pluginsStore.setState({
    marketplaces: [marketplace],
    catalog: createPluginCatalogStore({
      identity: () => Promise.resolve("account"),
      catalogPlugins: () => Promise.resolve({ data: [], nextCursor: null }),
      searchPlugins: () =>
        Promise.resolve({
          data: [
            { plugin: plugin("Public computer tool"), marketplaceName: "openai-curated-remote", marketplacePath: null }
          ],
          nextCursor: null
        })
    })
  })
  const view = render(<PluginsPage cwd={null} active />)
  expect(await view.findByText("No plugins found")).toBeInTheDocument()
  fireEvent.change(view.getByPlaceholderText("Search plugins"), { target: { value: "computer" } })
  expect(await view.findByRole("button", { name: "Public computer tool" })).toBeVisible()
  expect(view.queryByRole("heading", { name: "Bundled catalog" })).toBeNull()
  expect(view.queryByRole("button", { name: "unified-computer-use" })).toBeNull()
  expect(view.queryByRole("button", { name: "Public" })).toBeNull()
  expect(view.queryByRole("button", { name: "Personal" })).toBeNull()

  fireEvent.change(view.getByPlaceholderText("Search plugins"), { target: { value: "" } })
  expect(view.getByRole("button", { name: "Public" })).toBeVisible()
  expect(view.getByRole("button", { name: "Personal" })).toBeVisible()
  expect(await view.findByText("No plugins found")).toBeInTheDocument()
})

test("plugin controls and skill scopes follow a language change without remounting the page", async () => {
  const installed = plugin("Installed example", true)
  const disabled = { ...plugin("Disabled example", true), enabled: false }
  const marketplace: PluginMarketplaceEntry = {
    name: "Example catalog",
    path: "/catalog/marketplace.json",
    interface: null,
    plugins: [
      plugin("Available example"),
      installed,
      { ...plugin("Unavailable example"), availability: "DISABLED_BY_ADMIN" },
      plugin("Installing example")
    ]
  }
  const skills: SkillMetadata[] = (["user", "repo", "system", "admin"] as const).map((scope) => ({
    name: `${scope} skill`,
    description: "Catalog description",
    path: `/skills/${scope}`,
    scope,
    enabled: scope !== "repo",
    pluginId: null
  }))
  pluginsStore.setState({
    marketplaces: [marketplace],
    installed: [installed, disabled].map((plugin) => ({ plugin, marketplace })),
    busyIds: { "Installing example": "installing" },
    skills,
    skillProjects: { "/example/project": ["/skills/repo"] }
  })
  const view = render(<PluginsPage cwd={null} active />)
  expect(view.getByRole("button", { name: "Plugins" })).toHaveAttribute("aria-current", "page")
  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  expect(view.getByPlaceholderText("Search plugins")).toBeDefined()
  expect(view.getByLabelText("Installed", { selector: "svg" })).toBeDefined()
  expect(view.getByRole("button", { name: "Installing" })).toBeDefined()

  await act(async () => {
    await i18n.changeLanguage("zh-CN")
  })
  expect(view.getByRole("heading", { name: "插件", level: 1 })).toBeDefined()
  expect(view.getByRole("button", { name: "插件" })).toHaveAttribute("aria-current", "page")
  expect(view.getByPlaceholderText("搜索插件")).toBeDefined()
  expect(view.queryByPlaceholderText("openai/plugins 或 git@github.com:org/repo.git")).toBeNull()
  expect(view.getByRole("button", { name: "升级" })).toBeDefined()
  expect(view.getByRole("button", { name: "添加" })).toBeDefined()
  expect(view.getAllByRole("button", { name: "安装" })).toHaveLength(2)
  expect(view.getByLabelText("已安装", { selector: "svg" })).toBeDefined()
  expect(view.getByRole("button", { name: "正在安装" })).toBeDefined()
  expect(view.getByTitle("不可用").hasAttribute("disabled")).toBe(true)
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "页面操作" }))))
  expect(view.getByRole("menuitem", { name: "移除市场" })).toBeDefined()
  await act(() => Promise.try(() => fireEvent.keyDown(view.getByRole("menu"), { key: "Escape" })))

  const installedNavigation = within(view.getByRole("navigation", { name: "已安装" }))
  expect(installedNavigation.getByRole("button", { name: "Installed example" })).toBeVisible()
  expect(installedNavigation.getByRole("button", { name: "Disabled example" })).toBeVisible()
  await act(async () => {
    await i18n.changeLanguage("en")
  })
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Skills" }))))
  for (const scope of ["Personal", "project", "System", "Admin"])
    expect(view.getByRole("tab", { name: scope })).toBeDefined()
  fireEvent.click(view.getByRole("tab", { name: "project" }))
  fireEvent.click(within(view.getByRole("tabpanel", { name: "project" })).getByRole("button", { name: "repo skill" }))
  expect(await view.findByRole("switch", { name: "Enable skill: repo skill" })).toBeDefined()
  expect(view.container.textContent).not.toMatch(/plugins\.|returned an object/)
})

test("empty plugin and skill lists have translated messages in both supported UI languages", async () => {
  const view = render(<PluginsPage cwd={null} active />)
  expect(await view.findByText("No plugins found")).toBeDefined()
  expect(view.getByText("No plugins installed")).toBeDefined()
  await act(() => Promise.try(() => fireEvent.click(view.getByRole("button", { name: "Skills" }))))
  expect(view.getByText("No skills found")).toBeDefined()
  await act(async () => {
    await i18n.changeLanguage("zh-CN")
  })
  expect(view.getByText("找不到技能")).toBeDefined()
  fireEvent.click(view.getByRole("button", { name: "插件" }))
  expect(view.getByText("尚未安装插件")).toBeDefined()
  expect(await view.findByText("未找到插件")).toBeDefined()
})

test("plugin icons use the same local Figma asset in marketplace and installed lists", async (): Promise<void> => {
  const entry = plugin("alpha", true)
  const marketplace: PluginMarketplaceEntry = {
    name: "Example catalog",
    path: "/catalog/marketplace.json",
    interface: null,
    plugins: [entry]
  }
  pluginsStore.setState({ marketplaces: [marketplace], installed: [{ plugin: entry, marketplace }] })
  const view = render(<PluginsPage cwd={null} active />)
  const image = must(view.container.querySelector("svg:has(use)"), "plugin icon")
  const definition = must(view.container.querySelector("#plugin-ladybug"), "shared plugin definition")
  expect(view.container.querySelectorAll("symbol")).toHaveLength(65)
  expect(definition.closest('[role="tabpanel"]')).toBeNull()
  const href = must(image.querySelector("use"), "plugin symbol").getAttribute("href")
  expect(href?.endsWith("#plugin-ladybug")).toBe(true)
  expect(image.getAttribute("aria-hidden")).toBe("true")
  expect(must(view.container.querySelector("use"), "installed plugin icon").getAttribute("href")).toBe(href)
  expect(view.container.querySelector("#plugin-ladybug")).toBe(definition)
  await act(async () => i18n.changeLanguage("zh-CN"))
  expect(must(view.container.querySelector("use"), "localized plugin icon").getAttribute("href")).toBe(href)
})

test("scrolling appends server pages without page buttons and search accepts semantic matches", async () => {
  let intersect: IntersectionObserverCallback = () => {}
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  const browse = vi.fn(({ cursor }: { cursor?: string | null } = {}) =>
    Promise.resolve({
      data: Array.from({ length: 50 }, (_, index) => ({
        plugin: plugin(`Remote ${index + (cursor ? 50 : 0)}`),
        marketplaceName: "remote",
        marketplacePath: null
      })),
      nextCursor: cursor ? null : "next"
    })
  )
  const search = vi.fn(() =>
    Promise.resolve({
      data: [{ plugin: plugin("Semantic result"), marketplaceName: "remote", marketplacePath: null }],
      nextCursor: null
    })
  )
  pluginsStore.setState({
    catalog: createPluginCatalogStore({
      identity: () => Promise.resolve("account"),
      catalogPlugins: browse,
      searchPlugins: search
    })
  })
  const view = render(<PluginsPage cwd={null} active />)
  await waitFor(() => expect(view.getAllByRole("button", { name: "Install" })).toHaveLength(50))
  expect(browse).toHaveBeenCalledOnce()
  expect(view.queryByRole("button", { name: "Next" })).not.toBeInTheDocument()
  expect(view.queryByRole("button", { name: "Previous" })).not.toBeInTheDocument()
  await act(() => {
    intersect([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    intersect([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    return Promise.resolve()
  })
  await waitFor(() => expect(view.getAllByRole("button", { name: "Install" })).toHaveLength(100))
  expect(browse).toHaveBeenCalledTimes(2)
  expect(browse).toHaveBeenLastCalledWith({
    cursor: "next",
    limit: 50,
    signal: expect.any(AbortSignal) as AbortSignal,
    accountId: "account"
  })
  fireEvent.change(view.getByPlaceholderText("Search plugins"), { target: { value: "mail" } })
  await waitFor(() => expect(view.getByRole("button", { name: "Semantic result" })).toBeInTheDocument())
  expect(search).toHaveBeenCalledWith({
    searchTerm: "mail",
    cursor: null,
    limit: 50,
    signal: expect.any(AbortSignal) as AbortSignal,
    accountId: "account"
  })
  expect(view.queryByRole("button", { name: "Remote 0" })).not.toBeInTheDocument()
})

test("the upgrade spinner belongs only to an upgrade, not plugin mutations or catalog refresh", async () => {
  const view = render(<PluginsPage cwd={null} active />)
  const upgrade = view.getByRole("button", { name: "Upgrade" })
  await act(() => Promise.try(() => pluginsStore.setState({ busyIds: { alpha: "installing" }, loading: true })))
  expect(upgrade).toHaveAttribute("aria-busy", "false")
  expect(upgrade).toBeEnabled()
  await act(() => Promise.try(() => pluginsStore.setState({ upgrading: true })))
  expect(upgrade).toHaveAttribute("aria-busy", "true")
  expect(upgrade).toBeDisabled()
  await act(() => Promise.try(() => pluginsStore.setState({ upgrading: false })))
  expect(upgrade).toBeEnabled()
})

test("installed plugins have functional switches disabled while the plugin is busy", async () => {
  const target: PluginSummary = { ...plugin("Example", true), source: { type: "local", path: "/local/Example" } }
  const marketplace: PluginMarketplaceEntry = { name: "local", path: "/local", interface: null, plugins: [target] }
  const toggle = vi.fn().mockResolvedValue(undefined)
  pluginsStore.setState({ installed: [{ plugin: target, marketplace }], setPluginEnabled: toggle })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(within(view.getByRole("navigation", { name: "Installed" })).getByRole("button", { name: "Example" }))
  const control = view.getByRole("switch", { name: "Disable Example" })
  expect(control).toBeChecked()
  await act(() => Promise.try(() => fireEvent.click(control)))
  expect(toggle).toHaveBeenCalledWith(target, false)
  await act(() => Promise.try(() => pluginsStore.setState({ busyIds: { Example: "toggling" } })))
  expect(control).toHaveAttribute("aria-disabled", "true")
})

test("installed remote plugins can be uninstalled but have no switch, because ChatGPT enables them", async () => {
  const target = plugin("Remote", true)
  const marketplace: PluginMarketplaceEntry = { name: "remote", path: null, interface: null, plugins: [target] }
  pluginsStore.setState({ installed: [{ plugin: target, marketplace }] })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(within(view.getByRole("navigation", { name: "Installed" })).getByRole("button", { name: "Remote" }))
  await view.findByRole("heading", { name: "Remote" })
  expect(view.queryByRole("switch")).toBeNull()
  expect(document.body).toContainOneByRole("button", { name: "Uninstall" })
})

test("details read the selected source, retry failures, and preserve the catalog search on return", async () => {
  const target = plugin("Source plugin")
  const marketplace: PluginMarketplaceEntry = { name: "source", path: "/source", interface: null, plugins: [target] }
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("Source unavailable"))
    .mockResolvedValue({
      summary: target,
      marketplaceName: "source",
      marketplacePath: "/source",
      shareUrl: null,
      description: "Long description from source",
      skills: [
        {
          name: "Source skill",
          description: "Complete skill description",
          shortDescription: "Short skill description",
          interface: null,
          path: null,
          enabled: true
        }
      ],
      mcpServers: ["source-mcp"],
      hooks: [],
      apps: [],
      scheduledTasks: null
    })
  pluginsStore.setState({ marketplaces: [marketplace], readPlugin: read })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  fireEvent.change(view.getByPlaceholderText("Search plugins"), { target: { value: "Source" } })
  fireEvent.click(view.getByRole("button", { name: "Source plugin" }))
  expect(await view.findByRole("alert")).toHaveTextContent("Source unavailable")
  expect(read).toHaveBeenCalledWith({ plugin: target, marketplace })
  fireEvent.click(view.getByRole("button", { name: "Retry" }))
  expect(await view.findByText("Long description from source")).toBeVisible()
  expect(view.getByText("source-mcp")).toBeVisible()
  fireEvent.click(view.getByRole("button", { name: /Source skill/ }))
  expect(await view.findByRole("dialog")).toHaveTextContent("Complete skill description")
  fireEvent.keyDown(view.getByRole("dialog"), { key: "Escape" })
  fireEvent.click(
    within(view.getByRole("navigation", { name: "Manage extensions" })).getByRole("button", { name: "Plugins" })
  )
  expect(view.getByPlaceholderText("Search plugins")).toHaveValue("Source")
})

test("install controls do not open details, and detail actions follow refreshed installation state", async () => {
  const target: PluginSummary = { ...plugin("Installable"), source: { type: "local", path: "/local/Installable" } }
  const marketplace: PluginMarketplaceEntry = { name: "source", path: "/source", interface: null, plugins: [target] }
  const read = vi.fn().mockResolvedValue({
    summary: target,
    description: null,
    skills: [],
    mcpServers: [],
    hooks: [],
    apps: [],
    scheduledTasks: null
  })
  const install = vi.fn().mockResolvedValue({ authPolicy: "ON_USE", appsNeedingAuth: [] })
  const uninstall = vi.fn().mockResolvedValue(undefined)
  const toggle = vi.fn().mockResolvedValue(undefined)
  pluginsStore.setState({ marketplaces: [marketplace], readPlugin: read, install, uninstall, setPluginEnabled: toggle })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  fireEvent.click(view.getByRole("button", { name: "Install" }))
  expect(install).toHaveBeenCalledWith({ plugin: target, marketplace })
  expect(read).not.toHaveBeenCalled()
  fireEvent.click(view.getByRole("button", { name: "Installable" }))
  await view.findByRole("heading", { name: "Installable" })
  const installed = { ...target, installed: true, enabled: true }
  await act(() => Promise.try(() => pluginsStore.setState({ installed: [{ plugin: installed, marketplace }] })))
  fireEvent.click(view.getByRole("switch", { name: "Disable Installable" }))
  expect(toggle).toHaveBeenCalledWith(installed, false)
  fireEvent.click(view.getByRole("button", { name: "Uninstall" }))
  expect(uninstall).toHaveBeenCalledWith(installed)
  await act(() => Promise.try(() => pluginsStore.setState({ installed: [] })))
  expect(view.getByRole("button", { name: "Install plugin" })).toBeEnabled()
})

test("skills are directly accessible, searchable by description and scoped, with live details", async () => {
  const skills: SkillMetadata[] = [
    {
      name: "Research",
      description: "Compare primary evidence",
      path: "/skills/research",
      scope: "user",
      enabled: true,
      pluginId: null
    },
    {
      name: "Review",
      description: "Review project code",
      path: "/repo/review",
      scope: "repo",
      enabled: false,
      pluginId: null
    }
  ]
  pluginsStore.setState({ skills, skillProjects: { "/work/alwith-desktop": ["/repo/review"] } })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  fireEvent.change(view.getByRole("textbox", { name: "Search skills" }), { target: { value: "evidence" } })
  const summary = within(view.getByRole("region", { name: "Installed" }))
  expect(await summary.findByRole("button", { name: "Research" })).toBeVisible()
  expect(view.queryByRole("button", { name: "Review" })).toBeNull()
  fireEvent.click(summary.getByRole("button", { name: "Research" }))
  const dialog = await view.findByRole("dialog")
  expect(dialog).not.toHaveTextContent("Location")
  await act(() =>
    Promise.try(() =>
      pluginsStore.setState({
        skills: [{ ...skills[0], enabled: false }, skills[1]],
        busySkills: { "/skills/research": true }
      })
    )
  )
  expect(within(dialog).getByRole("switch", { name: "Enable skill: Research" })).toHaveAttribute(
    "aria-disabled",
    "true"
  )
  fireEvent.keyDown(dialog, { key: "Escape" })
  fireEvent.click(view.getByRole("button", { name: "Clear search" }))
  fireEvent.click(view.getByRole("tab", { name: "alwith-desktop" }))
  const project = within(view.getByRole("tabpanel", { name: "alwith-desktop" }))
  expect(project.getByRole("button", { name: "Review" })).toBeVisible()
  expect(project.queryByRole("button", { name: "Research" })).toBeNull()
  expect(view.queryByRole("tab", { name: "Admin" })).toBeNull()
  expect(summary.getByRole("button", { name: "Review" })).toBeVisible()
})

test("adding a marketplace retains the source after failure and closes only after success", async () => {
  const add = vi
    .fn()
    .mockRejectedValueOnce(new Error("Source offline"))
    .mockResolvedValueOnce({ marketplaceName: "example", alreadyAdded: false })
  pluginsStore.setState({ addMarketplace: add })
  const create = vi.fn()
  const view = render(<PluginsPage cwd={null} active onCreatePlugin={create} />)
  fireEvent.click(view.getByRole("button", { name: "Add" }))
  const menu = await view.findByRole("menu")
  expect(within(menu).getAllByRole("menuitem")).toHaveLength(2)
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Create plugin" }))
  expect(create).toHaveBeenCalledOnce()
  await waitFor(() => expect(view.queryByRole("menu")).toBeNull())
  fireEvent.click(view.getByRole("button", { name: "Add" }))
  fireEvent.click(await view.findByRole("menuitem", { name: "Add a marketplace" }))
  const dialog = await view.findByRole("dialog")
  fireEvent.change(within(dialog).getByLabelText("Source"), { target: { value: "org/catalog" } })
  fireEvent.click(within(dialog).getByRole("button", { name: "Add marketplace" }))
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Source offline")
  expect(within(dialog).getByLabelText("Source")).toHaveValue("org/catalog")
  fireEvent.click(within(dialog).getByRole("button", { name: "Add marketplace" }))
  await act(async () => {})
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull())
  expect(add).toHaveBeenLastCalledWith({ source: "org/catalog" })
})

test("the Skills toolbar opens skill creation from its own action", () => {
  const createSkill = vi.fn()
  const view = render(<PluginsPage cwd={null} active onCreateSkill={createSkill} />)
  expect(view.queryByRole("button", { name: "Create skill" })).toBeNull()
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  fireEvent.click(view.getByRole("button", { name: "Create skill" }))
  expect(createSkill).toHaveBeenCalledOnce()
})

test("load errors remain actionable from installed plugins and skills", () => {
  pluginsStore.setState({ pluginsError: "Catalog offline", skillsError: "Catalog offline" })
  const view = render(<PluginsPage cwd={null} active />)
  for (const name of ["Plugins", "Skills"]) {
    fireEvent.click(view.getByRole("button", { name }))
    if (name === "Plugins") fireEvent.click(view.getByRole("button", { name: "Personal" }))
    expect(view.getByRole("alert")).toHaveTextContent("Catalog offline")
    expect(view.getByRole("button", { name: "Retry" })).toBeEnabled()
  }
})

test("installed skills collapse to six, expand, and include disabled skills independently of source tabs", async () => {
  const skills: SkillMetadata[] = Array.from({ length: 9 }, (_, i) => ({
    name: `Skill ${i}`,
    description: "Description",
    path: `/skills/${i}`,
    scope: "user",
    enabled: i !== 8,
    pluginId: null
  }))
  pluginsStore.setState({ skills })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  const summary = within(view.getByRole("region", { name: "Installed" }))
  expect(summary.getAllByRole("button", { name: /^Skill / })).toHaveLength(6)
  fireEvent.click(summary.getByRole("button", { name: "Show 3 more" }))
  expect(summary.getAllByRole("button", { name: /^Skill / })).toHaveLength(9)
  expect(summary.getByText("Disabled")).toBeVisible()
  fireEvent.click(summary.getByRole("button", { name: "Show less" }))
  fireEvent.change(view.getByRole("textbox", { name: "Search skills" }), { target: { value: "Skill 8" } })
  expect(await summary.findByRole("button", { name: "Skill 8" })).toBeVisible()
  expect(summary.queryByRole("button", { name: "Show 3 more" })).toBeNull()
})

test("project membership uses response cwd, including inherited skills outside that directory", async () => {
  const inherited: SkillMetadata = {
    name: "Inherited",
    description: "Shared",
    path: "/repo/.agents/skills/shared/SKILL.md",
    scope: "repo",
    enabled: true,
    pluginId: null
  }
  pluginsStore.setState({
    skills: [inherited],
    skillProjects: { "/repo/frontend": [inherited.path], "/repo/backend": [inherited.path] }
  })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  expect(view.queryByRole("tab", { name: "Personal" })).toBeNull()
  expect(view.queryByRole("tab", { name: "Admin" })).toBeNull()
  fireEvent.click(view.getByRole("tab", { name: "backend" }))
  expect(
    within(view.getByRole("tabpanel", { name: "backend" })).getByRole("button", { name: "Inherited" })
  ).toBeVisible()
  await act(() =>
    Promise.try(() => pluginsStore.setState({ skills: [{ ...inherited, scope: "system" }], skillProjects: {} }))
  )
  expect(view.queryByRole("tab", { name: "backend" })).toBeNull()
  expect(view.getByRole("tab", { name: "System" })).toHaveAttribute("aria-selected", "true")
})

test("sidebar navigation preserves independent searches and defaults to plugins", () => {
  const view = render(<PluginsPage cwd={null} active />)
  const navigation = within(view.getByRole("navigation", { name: "Manage extensions" }))
  expect(navigation.getAllByRole("button").map((button) => button.textContent)).toEqual(["Plugins", "Skills"])
  expect(navigation.getByRole("button", { name: "Plugins" })).toHaveAttribute("aria-current", "page")
  fireEvent.change(view.getByRole("textbox", { name: "Search plugins" }), { target: { value: "design" } })
  fireEvent.click(navigation.getByRole("button", { name: "Skills" }))
  expect(view.getByRole("textbox", { name: "Search skills" })).toHaveValue("")
  fireEvent.change(view.getByRole("textbox", { name: "Search skills" }), { target: { value: "review" } })
  fireEvent.click(navigation.getByRole("button", { name: "Plugins" }))
  expect(view.getByRole("textbox", { name: "Search plugins" })).toHaveValue("design")
  fireEvent.click(navigation.getByRole("button", { name: "Skills" }))
  expect(view.getByRole("textbox", { name: "Search skills" })).toHaveValue("review")
})

test("catalogs and installed sidebar show loading until connected", () => {
  client.store.setState({ connection: "connecting", agent: null })
  const view = render(<PluginsPage cwd={null} active />)
  expect(view.getByRole("status", { name: "Loading plugins…" }).querySelector('[data-slot="skeleton"]')).not.toBeNull()
  expect(within(view.getByRole("navigation", { name: "Installed" })).getByRole("status")).toBeVisible()
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  expect(view.getByRole("status", { name: "Loading skills…" }).querySelector('[data-slot="skeleton"]')).not.toBeNull()
})

test("the current project loads first and other projects are discovered automatically without a project button", async () => {
  client.store.setState({ projectContext: projectContext("/Users/example") })
  const refresh = vi.fn().mockResolvedValue(undefined)
  const discover = vi.fn().mockResolvedValue(undefined)
  pluginsStore.setState({ refresh, discoverSkillProjects: discover })
  client.store.setState({
    projectContext: {
      ...fakeProjectContext,
      homeDirectory: "/Users/example",
      codexChatDirectory: "/Users/example/Documents/Codex",
      chatDirectory: "/Users/example/Documents/ALwith"
    },
    sessionList: [
      { sessionId: "quick", cwd: "/Users/example/Documents/Codex/task", title: null, updatedAt: null, archived: false },
      { sessionId: "desktop", cwd: "/work/alwith-desktop", title: "Desktop", updatedAt: null, archived: false },
      { sessionId: "desktop-2", cwd: "/work/alwith-desktop", title: "Desktop 2", updatedAt: null, archived: false }
    ]
  })
  const view = render(<PluginsPage cwd="/work/alwith-u" active />)
  await waitFor(() => expect(refresh).toHaveBeenCalledWith(["/work/alwith-u"], { cached: true, resources: "all" }))
  refresh.mockClear()
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  expect(view.queryByRole("button", { name: "Project" })).toBeNull()
  await waitFor(() => expect(discover).toHaveBeenCalledWith(["/work/alwith-desktop"], expect.any(AbortSignal)))
  const signal = discover.mock.calls[0]?.[1] as AbortSignal
  view.rerender(<PluginsPage cwd="/work/alwith-u" active={false} />)
  expect(signal.aborted).toBe(true)
  view.rerender(<PluginsPage cwd="/work/alwith-u" active />)
  refresh.mockClear()
  await act(() =>
    Promise.try(() =>
      client.store.setState({
        sessionList: client.state.sessionList.map((sessionRow) => ({ ...sessionRow, title: "Renamed" }))
      })
    )
  )
  expect(refresh).not.toHaveBeenCalled()
  view.rerender(<PluginsPage cwd="/work/other" active />)
  await waitFor(() => expect(refresh).toHaveBeenCalledWith(["/work/other"], { cached: true, resources: "skills" }))
})

test("returning to a loaded catalog reuses its snapshot, including across remounts", async () => {
  client.store.setState({ sessionList: [] })
  const refresh = vi.fn((cwds: string[] = []) => {
    pluginsStore.setState({ loadedScope: JSON.stringify(cwds) })
    return Promise.resolve()
  })
  pluginsStore.setState({ refresh })
  const view = render(<PluginsPage cwd="/work/project" active />)
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  view.rerender(<PluginsPage cwd="/work/project" active={false} />)
  view.rerender(<PluginsPage cwd="/work/project" active />)
  expect(refresh).toHaveBeenCalledTimes(1)
  view.unmount()
  render(<PluginsPage cwd="/work/project" active />)
  expect(refresh).toHaveBeenCalledTimes(1)
})

test("installed sidebar lists only installed plugins and switches right-hand details without losing navigation", async () => {
  const alpha = plugin("Installed alpha", true)
  const beta = plugin("Installed beta", true)
  const available = plugin("Available only")
  const marketplace: PluginMarketplaceEntry = {
    name: "source",
    path: "/source",
    interface: null,
    plugins: [alpha, beta, available]
  }
  const read = vi.fn(({ plugin }: { plugin: PluginSummary }) =>
    Promise.resolve({
      summary: plugin,
      description: `${plugin.name} details`,
      marketplaceName: marketplace.name,
      marketplacePath: marketplace.path,
      shareUrl: null,
      skills: [],
      onboardingSkill: null,
      mcpServers: [],
      hooks: [],
      apps: [],
      appTemplates: [],
      scheduledTasks: null
    })
  )
  pluginsStore.setState({
    marketplaces: [marketplace],
    installed: [
      { plugin: alpha, marketplace },
      { plugin: beta, marketplace }
    ],
    readPlugin: read
  })
  const view = render(<PluginsPage cwd={null} active />)
  const sidebar = view.getByRole("complementary", { name: "Customize navigation" })
  const installed = within(view.getByRole("navigation", { name: "Installed" }))
  expect(installed.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Installed alpha",
    "Installed beta"
  ])
  expect(installed.queryByRole("button", { name: "Available only" })).toBeNull()
  fireEvent.click(installed.getByRole("button", { name: "Installed alpha" }))
  expect(await view.findByText("Installed alpha details")).toBeVisible()
  expect(sidebar).toBeVisible()
  expect(installed.getByRole("button", { name: "Installed alpha" })).toHaveAttribute("aria-current", "page")
  fireEvent.click(installed.getByRole("button", { name: "Installed beta" }))
  expect(await view.findByText("Installed beta details")).toBeVisible()
  expect(view.queryByText("Installed alpha details")).toBeNull()
  expect(read).toHaveBeenLastCalledWith({ plugin: beta, marketplace })
  fireEvent.click(
    within(view.getByRole("navigation", { name: "Manage extensions" })).getByRole("button", { name: "Skills" })
  )
  expect(view.getByRole("heading", { name: "Skills", level: 1 })).toBeVisible()
  expect(sidebar).toBeVisible()
})

test("opening Customize loads installed plugins and defers both marketplaces until Plugins opens", async () => {
  const entry = plugin("Personal plugin", true)
  const marketplace = { name: "personal", path: "/catalog", interface: null, plugins: [entry] }
  const installed = vi
    .spyOn(client, "installedPlugins")
    .mockResolvedValue({ marketplaces: [marketplace], marketplaceLoadErrors: [] })
  const local = vi
    .spyOn(client, "listPlugins")
    .mockResolvedValue({ marketplaces: [], marketplaceLoadErrors: [], featuredPluginIds: [] })
  const skills = vi.spyOn(client, "listSkills").mockResolvedValue({ data: [] })
  const remote = vi.spyOn(pluginsStore.getState().catalog.getState(), "load")
  pluginsStore.getState().invalidate()
  pluginsStore.setState({ refresh: initialState.refresh })
  const extensions = { active: true, onOpen: () => {}, content: <section>Manage extensions</section> }
  const view = render(<PluginsPage cwd={null} active={false} extensions={extensions} />)
  expect(installed).not.toHaveBeenCalled()
  view.rerender(<PluginsPage cwd={null} active extensions={extensions} />)
  expect(await view.findByRole("button", { name: "Personal plugin" })).toBeVisible()
  expect(skills).not.toHaveBeenCalled()
  expect(local).not.toHaveBeenCalled()
  expect(remote).not.toHaveBeenCalled()
  const tabs = within(view.getByRole("navigation", { name: "Manage extensions" }))
  fireEvent.click(tabs.getByRole("button", { name: "Skills" }))
  view.rerender(<PluginsPage cwd={null} active extensions={{ ...extensions, active: false }} />)
  await waitFor(() => expect(skills).toHaveBeenCalledOnce())
  expect(local).not.toHaveBeenCalled()
  expect(remote).not.toHaveBeenCalled()
  fireEvent.click(tabs.getByRole("button", { name: "Plugins" }))
  await waitFor(() => expect(local).toHaveBeenCalledOnce())
  expect(remote).toHaveBeenCalled()
  expect(installed).toHaveBeenCalledOnce()
})

test("customization keeps extension management beside plugins and skills and returns to the selected catalog", async () => {
  function Customize() {
    const [extensionActive, setExtensionActive] = useState(false)
    return (
      <PluginsPage
        cwd={null}
        active
        onOpenCatalog={() => setExtensionActive(false)}
        extensions={{
          active: extensionActive,
          onOpen: () => setExtensionActive(true),
          content: <section aria-label="Extension management">Manage installed app extensions</section>
        }}
      />
    )
  }
  const view = render(<Customize />)
  const tabs = within(view.getByRole("navigation", { name: "Manage extensions" }))
  expect(tabs.getAllByRole("button").map((button) => button.textContent)).toEqual(["Extensions", "Plugins", "Skills"])
  await act(() => Promise.try(() => fireEvent.click(tabs.getByRole("button", { name: "Extensions" }))))
  expect(view.getByRole("region", { name: "Extension management" })).toBeVisible()
  expect(tabs.getByRole("button", { name: "Extensions" })).toHaveAttribute("aria-current", "page")
  expect(view.queryByRole("textbox", { name: "Search plugins" })).toBeNull()
  await act(() => Promise.try(() => fireEvent.click(tabs.getByRole("button", { name: "Skills" }))))
  expect(view.queryByRole("region", { name: "Extension management" })).toBeNull()
  expect(tabs.getByRole("button", { name: "Skills" })).toHaveAttribute("aria-current", "page")
})

test("skills and installed navigation stay usable during a slow marketplace request", () => {
  const target = plugin("Personal installed", true)
  const marketplace: PluginMarketplaceEntry = { name: "personal", path: "/catalog", interface: null, plugins: [target] }
  pluginsStore.setState({
    loading: true,
    pluginsLoading: true,
    skillsLoading: false,
    installedLoading: false,
    installed: [{ plugin: target, marketplace }],
    skills: [
      { name: "Ready skill", path: "/skills/ready", description: "Ready", scope: "user", enabled: true, pluginId: null }
    ]
  })
  const view = render(<PluginsPage cwd={null} active />)
  expect(view.getByRole("button", { name: "Personal installed" })).toBeVisible()
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  expect(view.getAllByRole("button", { name: "Ready skill" })[0]).toBeVisible()
  expect(view.queryByRole("status", { name: "Loading skills…" })).toBeNull()
  expect(view.getByRole("button", { name: "Refresh" })).toBeEnabled()
})

test("a marketplace error is confined to plugins and does not hide cached skills during refresh", () => {
  pluginsStore.setState({
    pluginsError: "Remote catalog offline",
    skillsLoading: true,
    skills: [
      {
        name: "Cached skill",
        path: "/skills/cached",
        description: "Cached",
        scope: "user",
        enabled: true,
        pluginId: null
      }
    ]
  })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  expect(view.getByRole("alert")).toHaveTextContent("Remote catalog offline")
  fireEvent.click(view.getByRole("button", { name: "Skills" }))
  expect(view.queryByRole("alert")).toBeNull()
  expect(view.getAllByRole("button", { name: "Cached skill" })[0]).toBeVisible()
  expect(view.queryByRole("status", { name: "Loading skills…" })).toBeNull()
})

test("remote failures retain local plugins and retry without hiding the directory", async () => {
  const local: PluginMarketplaceEntry = {
    name: "Local",
    path: "/local",
    interface: null,
    plugins: [plugin("Local tool")]
  }
  const browse = vi
    .fn()
    .mockRejectedValueOnce(new Error("Service unavailable"))
    .mockResolvedValueOnce({ data: [], nextCursor: null })
  pluginsStore.setState({
    marketplaces: [local, { ...local, name: "openai-bundled", plugins: [plugin("Cached official plugin")] }],
    catalog: createPluginCatalogStore({
      identity: () => Promise.resolve("account"),
      catalogPlugins: () => Promise.resolve({ data: [], nextCursor: null }),
      browsePlugins: browse,
      searchPlugins: () => Promise.resolve({ data: [], nextCursor: null })
    })
  })
  const view = render(<PluginsPage cwd={null} active />)
  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  expect(view.getByRole("button", { name: "Local tool" })).toBeInTheDocument()
  fireEvent.click(view.getByRole("button", { name: "Public" }))
  const alert = await view.findByRole("alert")
  expect(alert).toHaveTextContent("Service unavailable")
  expect(view.queryByRole("button", { name: "Cached official plugin" })).toBeNull()
  fireEvent.click(within(alert).getByRole("button", { name: "Retry" }))
  await waitFor(() => expect(view.queryByRole("alert")).not.toBeInTheDocument())
  expect(browse).toHaveBeenCalledTimes(2)
  expect(await view.findByText("No plugins found")).toBeVisible()
  expect(view.queryByRole("button", { name: "Cached official plugin" })).toBeNull()
  fireEvent.click(view.getByRole("button", { name: "Personal" }))
  expect(view.getByRole("button", { name: "Local tool" })).toBeInTheDocument()
})

test("a hidden plugin page does not fetch remote pages", async () => {
  const browse = vi.fn(() => Promise.resolve({ data: [], nextCursor: null }))
  pluginsStore.setState({
    catalog: createPluginCatalogStore({
      identity: () => Promise.resolve("account"),
      catalogPlugins: browse,
      searchPlugins: () => Promise.resolve({ data: [], nextCursor: null })
    })
  })
  const view = render(<PluginsPage cwd={null} active={false} />)
  await act(async () => {})
  expect(browse).not.toHaveBeenCalled()
  view.rerender(<PluginsPage cwd={null} active />)
  await waitFor(() => expect(browse).toHaveBeenCalledOnce())
})
