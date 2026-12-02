import type { PluginServiceAuth, PluginSummary } from "@alwith/module-chat/client"
import { z } from "zod"

type PluginInterface = NonNullable<PluginSummary["interface"]>
export type PluginCatalogEntry = { plugin: PluginSummary; marketplaceName: string; marketplacePath: string | null }
export type PluginCatalogSection = { id: string; title: string; slug: string | null; entries: PluginCatalogEntry[] }
export type PluginCatalogPage = {
  data: PluginCatalogEntry[]
  nextCursor: string | null
  sections?: PluginCatalogSection[]
}
type PageParams = {
  cursor?: string | null
  limit?: number | null
  signal?: AbortSignal
  accountId?: string | null
}
export type PluginCatalogApi = {
  identity: () => Promise<string | null>
  catalogPlugins: (params?: PageParams) => Promise<PluginCatalogPage>
  searchPlugins: (params: PageParams & { searchTerm: string }) => Promise<PluginCatalogPage>
  browsePlugins?: (params?: PageParams) => Promise<PluginCatalogPage>
  categoryPlugins?: (params: PageParams & { slug: string; searchTerm: string }) => Promise<PluginCatalogPage>
}
export type PluginMarketplaceOptions = {
  readAuth: (refreshToken: boolean) => Promise<PluginServiceAuth | null>
  fetch: (input: URL, init: RequestInit) => Promise<Response>
}
const text = z.string().nullish()
const interfaceSchema = z.object({
  short_description: text,
  long_description: text,
  developer_name: text,
  category: text,
  capabilities: z.array(z.string()).nullish(),
  website_url: text,
  privacy_policy_url: text,
  terms_of_service_url: text,
  default_prompt: text,
  default_prompts: z.array(z.string()).nullish(),
  brand_color: text,
  composer_icon_url: text,
  logo_url: text,
  logo_url_dark: text,
  screenshot_urls: z.array(z.string()).nullish()
})
const pluginSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  installation_policy: z.enum(["NOT_AVAILABLE", "AVAILABLE", "INSTALLED_BY_DEFAULT"]),
  installation_policy_source: z.enum(["WORKSPACE_SETTING", "IMPLICIT_CANONICAL_APP"]).nullish(),
  must_show_installation_interstitial: z.boolean().nullish(),
  authentication_policy: z.enum(["ON_INSTALL", "ON_USE"]),
  // Match Codex's plugin-service alias and omitted-field default.
  status: z
    .enum(["AVAILABLE", "ENABLED", "DISABLED_BY_ADMIN"])
    .default("AVAILABLE")
    .transform((value) => (value === "ENABLED" ? "AVAILABLE" : value)),
  disabled_reason: z.enum(["disabled_by_admin", "plan_not_eligible", "required_app_unavailable", "unknown"]).nullish(),
  eligible_plan_types: z.array(z.string()).nullish(),
  release: z.object({
    version: text,
    display_name: text,
    description: text,
    keywords: z.array(z.string()).nullish(),
    interface: interfaceSchema.nullish()
  })
})
const pageSchema = z.object({
  plugins: z.array(pluginSchema),
  pagination: z.object({ next_page_token: text })
})
const previewSchema = pluginSchema
  .pick({
    id: true,
    status: true,
    disabled_reason: true
  })
  .extend({
    display_name: z.string().min(1),
    short_description: text,
    icon_url: text,
    icon_url_dark: text,
    keywords: z.array(z.string()).nullish(),
    installation_policy: pluginSchema.shape.installation_policy.optional()
  })
const homeSchema = z.object({
  sections: z.array(
    z.object({
      id: z.string().min(1),
      title: z.string(),
      url_slug: text,
      plugins: z.array(previewSchema)
    })
  )
})
const categorySchema = pageSchema.extend({ plugins: z.array(previewSchema) })

function summary(entry: z.infer<typeof pluginSchema>): PluginSummary {
  const release = entry.release
  const source = release.interface
  const prompts = source?.default_prompts ?? (source?.default_prompt ? [source.default_prompt] : null)
  const info: PluginInterface = {
    displayName: release.display_name ?? entry.name,
    shortDescription: source?.short_description ?? release.description ?? null,
    longDescription: source?.long_description ?? release.description ?? null,
    developerName: source?.developer_name ?? null,
    category: source?.category ?? null,
    capabilities: source?.capabilities ?? [],
    websiteUrl: source?.website_url ?? null,
    privacyPolicyUrl: source?.privacy_policy_url ?? null,
    termsOfServiceUrl: source?.terms_of_service_url ?? null,
    defaultPrompt: prompts?.slice(0, 3).map((prompt) => prompt.slice(0, 512)) ?? null,
    brandColor: source?.brand_color ?? null,
    composerIcon: null,
    composerIconUrl: source?.composer_icon_url ?? null,
    logo: null,
    logoDark: null,
    logoUrl: source?.logo_url ?? null,
    logoUrlDark: source?.logo_url_dark ?? null,
    screenshots: [],
    screenshotUrls: source?.screenshot_urls ?? []
  }
  return {
    id: `${entry.name}@openai-curated-remote`,
    remotePluginId: entry.id,
    version: release.version ?? null,
    localVersion: null,
    name: entry.name,
    shareContext: null,
    source: { type: "remote" },
    installed: false,
    installedAt: null,
    enabled: false,
    installPolicy: entry.installation_policy,
    installPolicySource: entry.installation_policy_source ?? null,
    mustShowInstallationInterstitial: entry.must_show_installation_interstitial ?? null,
    authPolicy: entry.authentication_policy,
    availability: entry.status,
    disabledReason: entry.disabled_reason ?? null,
    eligiblePlanTypes: entry.eligible_plan_types ?? null,
    interface: info,
    keywords: release.keywords ?? []
  }
}

function backend(auth: PluginServiceAuth): URL {
  const origin = new URL(auth.backendOrigin)
  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.port ||
    (origin.hostname !== "chatgpt.com" && !origin.hostname.endsWith(".chatgpt.com"))
  )
    throw new Error("Unsupported ChatGPT plugin-service origin")
  return origin
}

export class PluginAccountChangedError extends Error {}

function catalogEntry(plugin: PluginSummary): PluginCatalogEntry {
  return { plugin, marketplaceName: "openai-curated-remote", marketplacePath: null }
}

function previewEntry(entry: z.infer<typeof previewSchema>): PluginCatalogEntry {
  return catalogEntry(
    summary({
      ...entry,
      name: entry.id,
      installation_policy: entry.installation_policy ?? "AVAILABLE",
      authentication_policy: "ON_USE",
      release: {
        display_name: entry.display_name,
        keywords: entry.keywords,
        interface: {
          short_description: entry.short_description,
          logo_url: entry.icon_url,
          logo_url_dark: entry.icon_url_dark
        }
      }
    })
  )
}

/** HTTP catalog requests belong to U; only authentication reuses the Codex connection. */
export function createPluginMarketplace(options: PluginMarketplaceOptions): PluginCatalogApi {
  async function request<T>(
    path: string,
    query: URLSearchParams,
    params: PageParams,
    schema: z.ZodType<T>
  ): Promise<T | null> {
    const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(params.signal ? [params.signal] : [])])
    signal.throwIfAborted()
    const first = await options.readAuth(false)
    signal.throwIfAborted()
    if (params.accountId !== undefined && params.accountId !== (first?.accountId ?? null))
      throw new PluginAccountChangedError("ChatGPT account changed; refresh the plugin directory")
    if (!first) return null
    const url = new URL(path, backend(first))
    url.search = query.toString()
    for (let attempt = 0; attempt < 2; attempt++) {
      const auth = attempt === 0 ? first : await options.readAuth(true)
      signal.throwIfAborted()
      if (!auth || auth.accountId !== first.accountId || backend(auth).origin !== url.origin)
        throw new PluginAccountChangedError("ChatGPT account changed while loading plugins; refresh the directory")
      const response = await options.fetch(url, {
        method: "GET",
        redirect: "error",
        signal,
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          "ChatGPT-Account-ID": auth.accountId,
          "OpenAI-Product-SKU": "codex"
        }
      })
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel()
        continue
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`Plugin marketplace request failed (HTTP ${response.status})`)
      }
      const parsed = schema.safeParse(await response.json())
      signal.throwIfAborted()
      if (!parsed.success) throw new Error("Plugin marketplace returned an invalid page")
      return parsed.data
    }
    throw new Error("Plugin marketplace authentication failed")
  }
  async function readPage<T>(
    path: string,
    searchTerm: string | null,
    params: PageParams,
    schema: z.ZodType<{ plugins: T[]; pagination: { next_page_token?: string | null } }>,
    project: (entry: T) => PluginCatalogEntry
  ): Promise<PluginCatalogPage> {
    const limit = params.limit ?? 50
    if (!Number.isInteger(limit) || limit < 1 || limit > 50)
      throw new Error("Plugin page limit must be between 1 and 50")
    const query = new URLSearchParams({ scope: "GLOBAL", limit: String(limit) })
    if (params.cursor) query.set("pageToken", params.cursor)
    if (searchTerm !== null) query.set("q", searchTerm)
    const page = await request(path, query, params, schema)
    if (!page) return { data: [], nextCursor: null }
    // The continuation cursor advances past every entry in the returned page.
    return { data: page.plugins.map(project), nextCursor: page.pagination.next_page_token ?? null }
  }
  return {
    identity: async () => (await options.readAuth(false))?.accountId ?? null,
    catalogPlugins: (params = {}) =>
      readPage("/backend-api/ps/plugins/list", null, params, pageSchema, (entry) => catalogEntry(summary(entry))),
    searchPlugins: ({ searchTerm, ...params }) =>
      readPage("/backend-api/ps/plugins/search", searchTerm, params, pageSchema, (entry) =>
        catalogEntry(summary(entry))
      ),
    browsePlugins: async (params = {}) => {
      const home = await request("/backend-api/ps/plugins/home", new URLSearchParams(), params, homeSchema)
      return {
        data: [],
        nextCursor: null,
        sections:
          home?.sections.map(({ id, title, url_slug, plugins }) => ({
            id,
            title,
            slug: url_slug ?? null,
            entries: plugins.map(previewEntry)
          })) ?? []
      }
    },
    categoryPlugins: ({ slug, searchTerm, ...params }) =>
      readPage(
        `/backend-api/ps/plugin-categories/${encodeURIComponent(slug)}/plugins`,
        searchTerm || null,
        params,
        categorySchema,
        previewEntry
      )
  }
}
