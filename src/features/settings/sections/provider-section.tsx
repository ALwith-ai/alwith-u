// Model providers: the chat module's section over U's provider port, with U's own Codex box
// (it carries the usage reset) and the signed-in ALwith account's models.
import { ProviderSection as ModuleProviderSection } from "@alwith/module-chat/settings"

import { openPlatformTopUp } from "@/features/auth/open-account"
import { requestAccountProviderRefresh } from "@/features/auth/store"
import { providersPort } from "@/lib/providers"

import { CodexProviderSection } from "./codex-provider-section"
import { logProviderError, ProviderSettingsHost } from "./provider-host"
import { SettingGroup, SettingLabel } from "./shared"

export function ProviderSection() {
  return (
    <ProviderSettingsHost>
      <ModuleProviderSection
        port={providersPort}
        group={SettingGroup}
        label={SettingLabel}
        codex={<CodexProviderSection />}
        refreshAccountProviders={requestAccountProviderRefresh}
        openTopUp={openPlatformTopUp}
        logError={logProviderError}
      />
    </ProviderSettingsHost>
  )
}
