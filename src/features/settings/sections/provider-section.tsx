// Model providers: the chat module's section over U's provider port and settings bridge, with the
// signed-in ALwith account's models.
import { ProviderSection as ModuleProviderSection } from "@alwith/module-chat/settings"

import { openPlatformTopUp } from "@/features/auth/open-account"
import { requestAccountProviderRefresh } from "@/features/auth/store"
import { ActionCard } from "@/features/chat/action-card"
import { providersPort } from "@/lib/providers"
import { settingsBridge } from "@/lib/settings-bridge"

import { logProviderError, ProviderSettingsHost } from "./provider-host"
import { SettingGroup, SettingLabel } from "./shared"

export function ProviderSection() {
  return (
    <ProviderSettingsHost>
      <ModuleProviderSection
        port={providersPort}
        group={SettingGroup}
        label={SettingLabel}
        bridge={settingsBridge}
        renderAction={(action, onRespond) => <ActionCard action={action} onRespond={onRespond} />}
        refreshAccountProviders={requestAccountProviderRefresh}
        openTopUp={openPlatformTopUp}
        logError={logProviderError}
      />
    </ProviderSettingsHost>
  )
}
