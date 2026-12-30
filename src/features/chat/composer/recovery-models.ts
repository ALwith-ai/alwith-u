import { type GatewayModel, NATIVE_MODEL_GROUP } from "@alwith/module-chat/client"

import { gatewayModelId, providerGroups, type ProviderSnapshot } from "@/lib/providers"

export function recoveryModelGroups(snapshot: ProviderSnapshot | null, nativeModels: GatewayModel[] = []) {
  const groups = providerModelGroups(snapshot)
  if (nativeModels.length) {
    groups.unshift({
      groupId: NATIVE_MODEL_GROUP.id,
      name: NATIVE_MODEL_GROUP.name,
      options: nativeModels.map(({ id, label }) => ({ value: id, name: label ?? id }))
    })
  }
  return groups
}

function providerModelGroups(snapshot: ProviderSnapshot | null) {
  // Pending and failed snapshots include saved settings that the agent has yet to apply.
  if (snapshot?.status !== "applied" || snapshot.appliedRevision !== snapshot.revision) return []
  return providerGroups(snapshot).flatMap((group) => {
    // A group the snapshot has no entry for uses its catalog models.
    const provider = snapshot.providers[group.id] as ProviderSnapshot["providers"][string] | undefined
    if (provider?.configured === false) return []
    const ids = provider?.modelIds ?? group.models.map((model) => model.id)
    if (ids.length === 0) return []
    return [
      {
        groupId: group.id,
        name: group.name,
        options: ids.map((id) => ({
          value: gatewayModelId(group.id, id),
          name: group.models.find((model) => model.id === id)?.label ?? id
        }))
      }
    ]
  })
}
