import type { SavedEditorWorkspace } from "@alwith/module-editor"

import type { WorkspaceState } from "./workspace-state"

/** Remove only confirmed unavailable paths and select the next nearest surviving tab. */
export function availableHistory(state: WorkspaceState, unavailable: ReadonlySet<string>): WorkspaceState {
  const original = state.tabLayout ?? {
    tabs: state.tabs.map(({ path }) => ({ kind: "file" as const, path })),
    activeIndex: state.tabs.findIndex(({ path }) => path === state.activePath)
  }
  const entries = original.tabs
    .map((tab, index) => ({ tab, index }))
    .filter(({ tab }) => tab.kind === "new" || !unavailable.has(tab.path))
  const activeIndex =
    original.activeIndex === null || original.activeIndex < 0
      ? 0
      : entries.findIndex(({ index }) => index >= original.activeIndex!)
  const selected = entries.length === 0 ? null : activeIndex < 0 ? entries.length - 1 : activeIndex
  const active = selected === null ? undefined : entries[selected]!.tab
  return {
    ...state,
    tabs: state.tabs.filter(({ path }) => !unavailable.has(path)),
    tabLayout: {
      tabs: entries.length === 0 ? [{ kind: "new" }] : entries.map(({ tab }) => tab),
      activeIndex: selected ?? 0
    },
    activePath: active?.kind === "file" ? active.path : null
  }
}

/** Failed reads remain in preferences for the next restore, without reviving closed healthy tabs. */
export function retainFailedHistory(
  current: WorkspaceState,
  saved: WorkspaceState | null,
  pending: Set<string>
): WorkspaceState {
  for (const tab of current.tabs) pending.delete(tab.path)
  if (!saved || pending.size === 0) return current
  const layout: SavedEditorWorkspace = current.tabLayout ?? {
    tabs: current.tabs.map(({ path }) => ({ kind: "file", path })),
    activeIndex: current.tabs.findIndex(({ path }) => path === current.activePath)
  }
  const tabs = [...layout.tabs]
  let activeIndex = layout.activeIndex
  const original = saved.tabLayout?.tabs ?? saved.tabs.map(({ path }) => ({ kind: "file" as const, path }))
  original.forEach((tab, index) => {
    if (tab.kind !== "file" || !pending.has(tab.path)) return
    const position = Math.min(index, tabs.length)
    tabs.splice(position, 0, tab)
    if (activeIndex !== null && position <= activeIndex) activeIndex++
  })
  return {
    ...current,
    tabs: [...current.tabs, ...saved.tabs.filter(({ path }) => pending.has(path))],
    tabLayout: { tabs, activeIndex }
  }
}
