import { gatewayModelId, providerGroups, type ProviderSnapshot } from "@/lib/providers"

export function recoveryModelGroups(snapshot: ProviderSnapshot | null) {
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
