import { NATIVE_MODEL_GROUP } from "@alwith/module-chat/client"
import { ModelMenu, type ModelMenuProps } from "@alwith/module-chat/conversation"
import { type ModelCatalogOptions, ModelSettingsAction, presentModelCatalog } from "@alwith/module-chat/desktop"
import { useTranslation } from "react-i18next"

import { ModelIcon } from "@/components/icons/model-icon"
import { isEnterpriseModel } from "@/features/auth/enterprise-providers"

import type { recoveryModelGroups } from "./recovery-models"

/** U's addition to the shared model catalog: its enterprise models carry the enterprise mark. */
export const chatCatalog: ModelCatalogOptions = {
  providerIcon: (groupId, apiId) =>
    groupId === "finture-enterprise" || isEnterpriseModel(apiId) ? (
      <ModelIcon provider="alwith-enterprise" />
    ) : undefined
}

/** U's model menu: the shared presentation with its enterprise marks. */
export const chatModelMenu: Pick<ModelMenuProps, "catalog" | "defaultGroup" | "headerAction"> = {
  defaultGroup: NATIVE_MODEL_GROUP,
  catalog: (groups) => presentModelCatalog(groups, chatCatalog),
  headerAction: <ModelSettingsAction />
}

// A failed selection is not a current model. Leave it selectable for retry.
export function RecoveryModelPicker({
  sessionId,
  groups,
  disabled,
  onSelect,
  currentValue = ""
}: {
  sessionId: string
  groups: ReturnType<typeof recoveryModelGroups>
  disabled: boolean
  onSelect: (id: string, name: string) => void
  currentValue?: string
}) {
  const { t } = useTranslation()
  return (
    <ModelMenu
      {...chatModelMenu}
      sessionId={sessionId}
      options={[
        {
          configId: "model",
          category: "model",
          type: "select",
          name: t("chat.model.model"),
          currentValue,
          options: groups
        }
      ]}
      disabled={disabled || groups.length === 0}
      onModelChange={(id) => {
        const selected = groups.flatMap((group) => group.options).find((item) => item.value === id)
        if (!selected) throw new Error("Unknown recovery model")
        onSelect(id, selected.name)
      }}
    />
  )
}
