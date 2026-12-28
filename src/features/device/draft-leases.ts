const KEY = "alwith.device.draft-sessions"

type Store = Pick<Storage, "getItem" | "setItem">

/**
 * A draft conversation exists only in the page that prepared it. When the page reloads, the next page
 * prepares a new draft and nothing retires the old one, so a simulator the old draft attached would stay
 * leased to a conversation nobody can reach. The page therefore records its drafts where a reload can
 * read them, and the next page releases the ones it did not inherit.
 */
export function abandonedDrafts(store: Store): string[] {
  const saved: unknown = JSON.parse(store.getItem(KEY) ?? "[]")
  if (!Array.isArray(saved) || !saved.every((id): id is string => typeof id === "string"))
    throw Error("Stored draft sessions are not a list of ids")
  return saved
}

export function rememberDrafts(store: Store, drafts: readonly string[]): void {
  store.setItem(KEY, JSON.stringify(drafts))
}

/**
 * Releases what the previous page's drafts held, then keeps the record current. A draft that became a
 * conversation left the record when it was sent, so its simulator stays attached.
 */
export function trackDraftLeases(
  store: Store,
  drafts: () => readonly string[],
  subscribe: (changed: () => void) => void,
  release: (sessionId: string) => Promise<unknown>,
  report: (error: unknown) => void
): void {
  const current = new Set(drafts())
  for (const id of abandonedDrafts(store)) {
    if (!current.has(id)) void release(id).catch(report)
  }
  rememberDrafts(store, drafts())
  subscribe(() => rememberDrafts(store, drafts()))
}
