import type { PluginDetail } from "@alwith/module-chat/client"
import { convertFileSrc } from "@tauri-apps/api/core"
import { ChevronDownIcon, ChevronRightIcon, ExternalLinkIcon, LinkIcon, PlusIcon } from "lucide-react"
import { type ReactNode, useEffect, useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useStore } from "zustand"

import { Pane } from "@/components/alwith-ui/pane"
import {
  toolboxContentClassName,
  toolboxDialogClassName,
  ToolboxPageHeader
} from "@/components/alwith-ui/toolbox-layout"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { copyText } from "@/lib/clipboard"
import { openExternal } from "@/lib/open"

import { pluginsStore } from "./instance"
import { MoreActionsMenu } from "./more-actions-menu"
import { PluginAppDialog } from "./plugin-app-dialog"
import { type PluginBreadcrumbLink, PluginBreadcrumbs } from "./plugin-breadcrumbs"
import { PluginIcon, PluginIconTile } from "./plugin-icon"
import { SkillDocument } from "./skill-document"
import { SkillIcon } from "./skill-icon"
import { matchesPlugin, type PluginEntry } from "./store"

const visibleSkillLimit = 5

/** Plugin overview, included capabilities and source information. */
export function PluginDetailPage({
  entry,
  onCatalog,
  category
}: {
  entry: PluginEntry
  onCatalog: () => void
  category?: PluginBreadcrumbLink
}) {
  const { t } = useTranslation()
  const read = useStore(pluginsStore, (state) => state.readPlugin)
  const installed = useStore(pluginsStore, (state) =>
    state.installed.find(({ plugin }) => matchesPlugin(plugin, entry.plugin))
  )
  const busy = useStore(pluginsStore, (state) => state.busyIds[installed?.plugin.id ?? entry.plugin.id])
  const install = useStore(pluginsStore, (state) => state.install)
  const uninstall = useStore(pluginsStore, (state) => state.uninstall)
  const toggle = useStore(pluginsStore, (state) => state.setPluginEnabled)
  const [detail, setDetail] = useState<PluginDetail | null>(() => pluginsStore.getState().cachedPlugin(entry) ?? null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [skill, setSkill] = useState<PluginDetail["skills"][number] | null>(null)
  const [app, setApp] = useState<PluginDetail["apps"][number] | null>(null)
  const [skillsExpanded, setSkillsExpanded] = useState(false)
  const skillListId = useId()
  useEffect(() => {
    let alive = true
    setError(null)
    setDetail(pluginsStore.getState().cachedPlugin(entry) ?? null)
    void read(entry).then(
      (result) => {
        if (alive) setDetail(result)
      },
      (failure: unknown) => {
        if (alive) setError(failure instanceof Error ? failure.message : String(failure))
      }
    )
    return () => {
      alive = false
    }
  }, [entry, read, attempt])
  const summary = detail?.summary ?? entry.plugin
  const current = installed?.plugin ?? summary
  const configuredShareId = /^([^@]+)@(openai-bundled|openai-primary-runtime)$/.exec(summary.id)
  const shareUrl =
    [detail?.shareUrl, summary.shareContext?.shareUrl].find(isSourceUrl) ??
    (configuredShareId
      ? `https://chatgpt.com/plugins/share/${encodeURIComponent(configuredShareId[1])}@${configuredShareId[2]}`
      : null)
  const info = summary.interface
  const title = info?.displayName ?? summary.name
  const unavailable = current.availability !== "AVAILABLE" || current.installPolicy === "NOT_AVAILABLE"
  const developer = info?.developerName?.trim()
  const version = current.localVersion ?? current.version
  const capabilities = info?.capabilities.join(", ")
  const sourceLinks = [
    { url: info?.websiteUrl, label: t("plugins.detail.website") },
    { url: info?.privacyPolicyUrl, label: t("plugins.detail.privacyPolicy") },
    { url: info?.termsOfServiceUrl, label: t("plugins.detail.termsOfService") }
  ].filter((link): link is { url: string; label: string } => isSourceUrl(link.url))
  const shortDescription = info?.shortDescription?.trim()
  const subtitle =
    developer && shortDescription
      ? t("plugins.detail.developerAndDescription", { developer, description: shortDescription })
      : developer
        ? t("plugins.detail.developedBy", { developer })
        : shortDescription
  const description = info?.longDescription?.trim() || detail?.description?.trim()
  const skills = detail?.skills ?? []
  const visibleSkills = skillsExpanded ? skills : skills.slice(0, visibleSkillLimit)
  const screenshots = [
    ...(info?.screenshots.map((path) => convertFileSrc(path)) ?? []),
    ...(info?.screenshotUrls ?? [])
  ]
  return (
    <div className="toolbox-surface flex min-h-0 flex-1 flex-col overflow-hidden">
      <ToolboxPageHeader>
        <header className="flex min-w-0 flex-col gap-4">
          <PluginBreadcrumbs title={title} onCatalog={onCatalog} category={category} />
          <div className="flex min-h-9 flex-wrap items-start gap-x-4 gap-y-3">
            <div className="flex min-w-[min(100%,13rem)] flex-1 items-center gap-3">
              <PluginIconTile name={summary.name} info={summary.interface} className="size-10" />
              <div className="min-w-0">
                <h1 className="text-2xl leading-8 font-semibold break-words">{title}</h1>
                {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
              </div>
            </div>
            <div className="ms-auto flex shrink-0 items-center gap-3">
              {shareUrl && (
                <MoreActionsMenu label={t("plugins.detail.moreActions")}>
                  <DropdownMenuItem
                    onClick={async () => {
                      try {
                        await copyText(shareUrl)
                        toast.success(t("actions.copied"))
                      } catch {
                        toast.error(t("plugins.detail.copyLinkError"))
                      }
                    }}
                  >
                    <LinkIcon />
                    {t("plugins.detail.copyLink")}
                  </DropdownMenuItem>
                </MoreActionsMenu>
              )}
              {installed ? (
                <>
                  {current.source.type === "remote" ? null : (
                    <Switch
                      checked={current.enabled}
                      disabled={!!busy || unavailable}
                      aria-label={t(current.enabled ? "plugins.card.disable" : "plugins.card.enable", {
                        pluginName: title
                      })}
                      onCheckedChange={(enabled) => void toggle(current, enabled)}
                    />
                  )}
                  <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void uninstall(current)}>
                    {busy ? <Spinner /> : t("plugins.detail.uninstall")}
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  className="shrink-0"
                  disabled={!!busy || unavailable}
                  onClick={() => void install(entry).catch(() => {})}
                >
                  {busy ? (
                    <Spinner aria-hidden="true" data-icon="inline-start" />
                  ) : (
                    !unavailable && <PlusIcon aria-hidden="true" data-icon="inline-start" />
                  )}
                  {t(
                    unavailable
                      ? "plugins.detail.unavailable"
                      : busy
                        ? "plugins.detail.installing"
                        : "plugins.detail.install"
                  )}
                </Button>
              )}
            </div>
          </div>
        </header>
      </ToolboxPageHeader>
      <Pane className="pe-0" viewportClassName="pe-0">
        <div className={`${toolboxContentClassName} pt-2`}>
          {!detail && !error && (
            <div role="status" className="mt-8 flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              {t("plugins.detail.loading")}
            </div>
          )}
          {error && (
            <div role="alert" className="mt-8 space-y-2">
              <p className="text-sm text-destructive">
                {t("plugins.detail.errorTitle")}: {error}
              </p>
              <Button variant="outline" size="sm" className="h-9" onClick={() => setAttempt((value) => value + 1)}>
                {t("plugins.loadError.retry")}
              </Button>
            </div>
          )}
          {description && description !== shortDescription && (
            <p className="mt-8 text-sm leading-6 whitespace-pre-wrap">{description}</p>
          )}
          {screenshots.length > 0 && (
            <div className="mt-6 flex gap-3 overflow-x-auto">
              {[...new Set(screenshots)].map((src) => (
                <img
                  key={src}
                  src={src}
                  alt={title}
                  loading="lazy"
                  className="max-h-72 max-w-full rounded-xl border object-contain"
                />
              ))}
            </div>
          )}
          {detail && detail.apps.length > 0 && (
            <DetailSection label={t("plugins.detail.apps")} count={detail.apps.length}>
              {detail.apps.map((item) => (
                <Button
                  key={item.id}
                  variant="ghost"
                  className="h-auto w-full justify-start gap-3 rounded-xl px-3 py-3 text-start whitespace-normal"
                  aria-haspopup="dialog"
                  onClick={() => setApp(item)}
                >
                  <PluginIconTile name={summary.name} info={summary.interface} className="size-8" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{item.name}</span>
                    {item.description && (
                      <span className="mt-1 block truncate text-[13px] leading-5 font-normal text-muted-foreground">
                        {item.description}
                      </span>
                    )}
                  </span>
                  <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground rtl:rotate-180" />
                </Button>
              ))}
            </DetailSection>
          )}
          {detail && detail.mcpServers.length > 0 && (
            <DetailSection label={t("plugins.detail.mcpServers")} count={detail.mcpServers.length}>
              {detail.mcpServers.map((name) => (
                <div key={name} className="flex items-center gap-3 px-3 py-2">
                  <PluginIcon name={summary.name} info={summary.interface} className="size-6 rounded-md" />
                  <span className="text-sm font-medium">{name}</span>
                </div>
              ))}
            </DetailSection>
          )}
          {skills.length > 0 && (
            <DetailSection label={t("plugins.detail.skills")} count={skills.length}>
              <div id={skillListId} className="flex flex-col gap-2">
                {visibleSkills.map((item) => (
                  <Button
                    key={item.path ?? item.name}
                    variant="ghost"
                    className="h-auto w-full justify-start gap-3 rounded-xl px-3 py-3 text-start whitespace-normal"
                    aria-haspopup="dialog"
                    onClick={() => setSkill(item)}
                  >
                    <SkillIcon name={item.name} info={item.interface} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{item.interface?.displayName ?? item.name}</span>
                      <span className="mt-1 block truncate text-[13px] leading-5 font-normal text-muted-foreground">
                        {item.interface?.shortDescription ?? item.shortDescription ?? item.description}
                      </span>
                    </span>
                    <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground rtl:rotate-180" />
                  </Button>
                ))}
              </div>
              {skills.length > visibleSkillLimit && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-fit text-muted-foreground"
                  aria-controls={skillListId}
                  aria-expanded={skillsExpanded}
                  onClick={() => setSkillsExpanded((expanded) => !expanded)}
                >
                  {skillsExpanded
                    ? t("plugins.sections.showLess")
                    : t("plugins.catalog.showMore", { count: skills.length - visibleSkillLimit })}
                  <ChevronDownIcon
                    aria-hidden="true"
                    className={skillsExpanded ? "rotate-180" : undefined}
                    data-icon="inline-end"
                  />
                </Button>
              )}
            </DetailSection>
          )}
          {detail && detail.hooks.length > 0 && (
            <DetailSection label={t("plugins.detail.hooks")} count={detail.hooks.length}>
              {detail.hooks.map((hook) => (
                <p key={hook.key} className="text-sm">
                  {hook.eventName}
                </p>
              ))}
            </DetailSection>
          )}
          {(capabilities || developer || info?.category || version || sourceLinks.length > 0) && (
            <section className="mt-8" aria-label={t("plugins.detail.information")}>
              <h2 className="border-b pb-3 text-base font-medium">{t("plugins.detail.information")}</h2>
              <dl className="mt-4 space-y-2">
                {capabilities && <InfoField label={t("plugins.detail.capabilities")}>{capabilities}</InfoField>}
                {developer && <InfoField label={t("plugins.detail.developer")}>{developer}</InfoField>}
                {info?.category && <InfoField label={t("plugins.detail.category")}>{info.category}</InfoField>}
                {version && <InfoField label={t("plugins.detail.version")}>{version}</InfoField>}
                {sourceLinks.map(({ url, label }) => (
                  <InfoField key={label} label={label}>
                    <SourceLink url={url} label={label} iconOnly />
                  </InfoField>
                ))}
              </dl>
            </section>
          )}
        </div>
      </Pane>
      <PluginAppDialog
        app={app}
        plugin={summary}
        onClose={() => setApp(null)}
        connection={app?.installUrl && <SourceLink url={app.installUrl} label={t("plugins.installModal.connect")} />}
      />
      <Dialog
        open={skill !== null}
        onOpenChange={(open) => {
          if (!open) setSkill(null)
        }}
      >
        <DialogContent className={toolboxDialogClassName}>
          {skill && (
            <>
              <div className="shrink-0 pr-8">
                <SkillIcon name={skill.name} info={skill.interface} className="size-9 shrink-0" />
              </div>
              <div className="min-h-0 space-y-6 overflow-y-auto overscroll-contain">
                <DialogHeader className="gap-3">
                  <DialogTitle className="text-2xl leading-8 font-semibold break-words">
                    {skill.interface?.displayName ?? skill.name}
                  </DialogTitle>
                  {skill.path !== null && (
                    <DialogDescription className="text-sm leading-6 break-words whitespace-pre-wrap">
                      {skill.description}
                    </DialogDescription>
                  )}
                </DialogHeader>
                <SkillDocument key={skill.path ?? skill.name} path={skill.path} description={skill.description} />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function InfoField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[clamp(6rem,27%,12rem)_minmax(0,1fr)] items-start gap-3 text-sm leading-6">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  )
}
function DetailSection({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={label} className="mt-8">
      <h2 className="text-base font-medium">
        {label} <span className="font-normal text-muted-foreground">{count}</span>
      </h2>
      <div className="mt-3 flex flex-col gap-2">{children}</div>
    </section>
  )
}
function isSourceUrl(url: string | null | undefined): url is string {
  return !!url && /^https?:\/\//i.test(url)
}

function SourceLink({ url, label, iconOnly = false }: { url: string; label: string; iconOnly?: boolean }) {
  if (!isSourceUrl(url)) return null
  return (
    <Button
      variant={iconOnly ? "ghost" : "link"}
      size={iconOnly ? "icon-xs" : undefined}
      className={iconOnly ? undefined : "h-auto p-0 text-xs text-muted-foreground"}
      aria-label={iconOnly ? label : undefined}
      title={url}
      onClick={() => void openExternal(url).catch((error: unknown) => toast.error(String(error)))}
    >
      {!iconOnly && label}
      <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
    </Button>
  )
}
