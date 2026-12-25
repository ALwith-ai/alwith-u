import { useHostSnapshot } from "@alwith/module-extension/react"
import { useTranslation } from "react-i18next"

import { ExtensionSettingsContent, ExtensionSettingsNavigation } from "@/features/extensions/extension-outlets"
import { ExtensionMount } from "@/features/extensions/extension-view"
import { getRuntime } from "@/features/extensions/runtime"
import { useExtensions } from "@/features/extensions/use-extensions"

export function SettingsExtensionNavigation({
  activeId,
  onSelect
}: {
  activeId: string | null
  onSelect: (id: string) => void
}) {
  const { host, state } = useExtensions()
  return (
    <ExtensionSettingsNavigation
      views={host.views}
      manifests={state.native?.installations.map((item) => item.manifest) ?? []}
      activeId={activeId}
      onSelect={onSelect}
    />
  )
}

export function SettingsExtensionPanel({ id }: { id: string }) {
  const { t } = useTranslation()
  const { views } = useHostSnapshot(getRuntime().host)
  const title = views.find((view) => view.id === id && view.kind === "settingsPages")?.title
  return (
    <section className="settings-content mx-auto w-full max-w-3xl" aria-label={title ?? t("extensions.unavailable")}>
      <ExtensionSettingsContent
        id={id}
        views={views}
        renderView={(view) => <ExtensionMount key={view.id} id={view.id} />}
      />
    </section>
  )
}
