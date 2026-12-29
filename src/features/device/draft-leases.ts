const KEY = "alwith.device.draft-sessions"

type Store = Pick<Storage, "getItem" | "setItem">
/** Each draft and the slot that owns it, such as the main window's new chat. */
type Drafts = Readonly<Record<string, string>>

/**
 * A draft conversation exists only in the page that prepared it. When the page reloads, the next page
 * prepares a new draft and nothing retires the old one, so a simulator the old draft attached would stay
 * leased to a conversation nobody can reach. The page therefore records its drafts where a reload can
 * read them, and the next page takes over what they held.
 */
export function abandonedDrafts(store: Store): Drafts {
  const saved: unknown = JSON.parse(store.getItem(KEY) ?? "{}")
  // Before slots were recorded this was a list of ids. Those drafts have no slot to be inherited through.
  if (Array.isArray(saved) && saved.every((id): id is string => typeof id === "string"))
    return Object.fromEntries(saved.map((id) => [id, ""]))
  if (
    typeof saved !== "object" ||
    saved === null ||
    Array.isArray(saved) ||
    !Object.values(saved).every((owner) => typeof owner === "string")
  )
    throw Error("Stored draft sessions are not a record of ids and their slots")
  return saved as Drafts
}

export function rememberDrafts(store: Store, drafts: Drafts): void {
  store.setItem(KEY, JSON.stringify(drafts))
}

/**
 * Hands what the previous page's drafts held to the drafts that replaced them, then keeps the record
 * current. The draft of the same slot inherits, so a simulator attached in a new chat is still there after
 * a reload. A draft whose slot gets no successor within `patience` is released. A draft that became a
 * conversation left the record when it was sent, so its simulator stays attached.
 */
export function trackDraftLeases(
  store: Store,
  drafts: () => Drafts,
  subscribe: (changed: () => void) => void,
  release: (sessionId: string) => Promise<unknown>,
  inherit: (from: string, to: string) => Promise<unknown>,
  report: (error: unknown) => void,
  patience = 15_000
): void {
  const current = drafts()
  const orphans = new Map<string, string>()
  for (const [id, owner] of Object.entries(abandonedDrafts(store))) {
    if (id in current) continue
    if (owner === "") void release(id).catch(report)
    else orphans.set(id, owner)
  }
  const settle = (): void => {
    const now = drafts()
    for (const [id, owner] of orphans) {
      const successor = Object.keys(now).find((candidate) => now[candidate] === owner)
      if (successor === undefined) continue
      orphans.delete(id)
      void inherit(id, successor).catch(report)
    }
  }
  settle()
  // Until an orphan is settled it stays on record, so a second reload still finds it.
  const remember = (): void => rememberDrafts(store, { ...Object.fromEntries(orphans), ...drafts() })
  remember()
  subscribe(() => {
    settle()
    remember()
  })
  if (orphans.size > 0)
    setTimeout(() => {
      for (const id of orphans.keys()) void release(id).catch(report)
      orphans.clear()
      remember()
    }, patience)
}
