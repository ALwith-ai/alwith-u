import type { ComposerDraft } from "@alwith/module-chat/conversation"
import type { TFunction } from "i18next"

export function skillCreatorDraft(t: TFunction): ComposerDraft {
  return {
    text: t("plugins.skills.createPrompt", { skill: "$skill-creator" }),
    attachments: [],
    mentions: [],
    modelId: null
  }
}
