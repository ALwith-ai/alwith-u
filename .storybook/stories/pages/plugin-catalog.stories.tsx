import type { PluginSummary } from "@alwith/module-chat/client"
import { createPluginCatalogStore } from "@alwith/module-chat/plugins"
import { useEffect } from "react"
import type { ComponentProps } from "react"

import { pluginsStore } from "../../../src/features/plugins/instance"
import { PluginsPage } from "../../../src/features/plugins/plugins-page"
import { client } from "../../../src/lib/client"
import preview from "../../preview"
import type { SharedMeta } from "../page-meta"

export function CatalogPreview({ loading = false }: { loading?: boolean }) {
  useEffect(() => {
    const previous = pluginsStore.getState()
    const app = client.state
    const plugins: PluginSummary[] = ["Research workspace", "Design tools", "Documents", "Team knowledge"].map(
      (name, index) => ({
        id: name,
        name,
        remotePluginId: null,
        version: "1.0.0",
        localVersion: null,
        source: { type: "local", path: "/example" },
        installed: index === 0,
        installedAt: null,
        enabled: index === 0,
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
      })
    )
    const marketplace = { name: "Example catalog", path: "/example", interface: null, plugins }
    const cachedOfficialMarketplace = {
      ...marketplace,
      name: "openai-bundled",
      interface: { displayName: "Cached official marketplace" }
    }
    const publicEntries = plugins.slice(1).map((plugin) => ({
      plugin,
      marketplaceName: "openai-curated-remote",
      marketplacePath: null
    }))
    const section = { id: "featured", title: "Popular", slug: "featured", entries: publicEntries }
    client.store.setState({
      connection: "ready",
      agent: {
        info: { name: "preview", version: "1" },
        protocolVersion: 2,
        capabilities: { _meta: { codex: { plugins: true, skills: true } } }
      }
    })
    const catalog = createPluginCatalogStore({
      identity: () => Promise.resolve("preview"),
      catalogPlugins: () => Promise.resolve({ data: [], nextCursor: null }),
      searchPlugins: () => Promise.resolve({ data: [], nextCursor: null }),
      browsePlugins: async () =>
        loading ? new Promise(() => {}) : { data: [], nextCursor: null, sections: [section] },
      categoryPlugins: () => Promise.resolve({ data: publicEntries, nextCursor: null })
    })
    pluginsStore.setState({
      loading,
      catalog,
      pluginsLoading: false,
      installedLoading: false,
      marketplaces: loading ? [cachedOfficialMarketplace, marketplace] : [marketplace],
      installed: [{ plugin: plugins[0], marketplace }],
      skillProjects: { "/work/alwith-desktop": ["/project/.agents/skills/review/SKILL.md"] },
      skills: [
        {
          name: "Research",
          description: "Find primary sources, compare evidence, and cite the documents used in your answer.",
          path: "/Users/example/.agents/skills/research/SKILL.md",
          scope: "user",
          enabled: true,
          pluginId: "Research workspace"
        },
        {
          name: "Review code",
          description: "Review the project for correctness and maintainability before shipping changes.",
          path: "/project/.agents/skills/review/SKILL.md",
          scope: "repo",
          enabled: true,
          pluginId: null
        },
        {
          name: "Create a skill",
          description: "Turn a repeatable workflow into instructions and resources for future conversations.",
          path: "/Users/example/.codex/skills/skill-creator/SKILL.md",
          scope: "system",
          enabled: false,
          pluginId: null
        }
      ],
      refresh: async () => {},
      readPlugin: ({ plugin }) =>
        Promise.resolve({
          summary: plugin,
          marketplaceName: marketplace.name,
          marketplacePath: marketplace.path,
          shareUrl: null,
          description: "Explore the capabilities included with this plugin.",
          onboardingSkill: null,
          appTemplates: [],
          skillProjects: { "/work/alwith-desktop": ["/project/.agents/skills/review/SKILL.md"] },
          skills: [],
          mcpServers: [],
          apps: [],
          hooks: [],
          scheduledTasks: null
        }),
      setSkillEnabled: (skill, enabled) => {
        pluginsStore.setState((state) => ({
          skills: state.skills.map((item) => (item.path === skill.path ? { ...item, enabled } : item))
        }))
        return Promise.resolve()
      }
    })
    return () => {
      pluginsStore.setState(previous, true)
      client.store.setState(app, true)
    }
  }, [loading])
  return (
    <div className="h-screen min-h-96 bg-background text-foreground">
      <PluginsPage cwd={null} active onCreatePlugin={() => {}} />
    </div>
  )
}

export const pageMeta = {
  parameters: { layout: "fullscreen" }
} satisfies SharedMeta<ComponentProps<typeof CatalogPreview>>

// pageMeta is shared with derived files, not a story.
const meta = preview.meta({
  title: "页面/负一屏/自定义/插件/目录布局",
  excludeStories: ["pageMeta", "CatalogPreview"],
  component: CatalogPreview,
  ...pageMeta
})
export const UnifiedCatalog = meta.story({ name: "公开与个人插件" })
export const Narrow = meta.story({
  name: "窄窗口",
  decorators: [
    (Story) => (
      <div className="max-w-[440px]">
        <Story />
      </div>
    )
  ]
})

export const Loading = meta.story({ name: "公开首页加载中", args: { loading: true } })
