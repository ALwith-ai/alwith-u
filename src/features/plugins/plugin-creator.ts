import type * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable"
import type { PluginSummary } from "@alwith/module-chat/client"
import type { ComposerDraft } from "@alwith/module-chat/conversation"
import { convertFileSrc } from "@tauri-apps/api/core"

const pluginName = "plugin-creator"
const marketplace = "openai-curated-remote"
export const pluginCreatorId = `${pluginName}@${marketplace}`
const connectorId = "connector_openai_plugin_creator"

export function pluginCreatorDraft(text: string, info: PluginSummary["interface"]): ComposerDraft {
  const localIcon = info?.composerIcon ?? info?.logo
  return {
    text: ` ${text}`,
    attachments: [],
    mentions: [],
    modelId: null,
    apps: [
      {
        id: connectorId,
        name: info?.displayName ?? "Plugin Creator",
        iconUrl: info?.composerIconUrl ?? info?.logoUrl ?? (localIcon ? convertFileSrc(localIcon) : null),
        iconUrlDark: info?.logoUrlDark,
        offset: 0
      }
    ]
  }
}

/** Route the existing inline connector chip to its owning Codex plugin. */
export function pluginCreatorPrompt(prompt: acp.ContentBlock[]): acp.ContentBlock[] {
  return prompt.map((block) =>
    block.type === "resource_link" && "uri" in block && block.uri === `app://${connectorId}`
      ? { ...block, uri: `plugin://${pluginCreatorId}` }
      : block
  )
}
