import type { CodexClientState } from "@alwith/module-chat/client"
import type { SessionListClient } from "@alwith/module-chat/session-list"

import { mobileTitlePreviews, useMobileSessionOrigins } from "@/features/mobile/session-origins"
import { errorMessage, logBackgroundError } from "@/lib/background-errors"
import { client } from "@/lib/client"
import i18n from "@/lib/i18n"

import { useActivityOrder } from "./activity-order"

let source: CodexClientState | undefined
let order: readonly string[] | undefined
let projected: CodexClientState | undefined
let origins: ReturnType<typeof useMobileSessionOrigins.getState> | undefined
let language: string | undefined

/** Only the list's activity controls are projected; conversation state stays on the real client. */
function snapshot(): CodexClientState {
  const state = client.state
  const ids = useActivityOrder.getState().ids
  const mobile = useMobileSessionOrigins.getState()
  if (projected && source === state && order === ids && origins === mobile && language === i18n.language)
    return projected
  source = state
  order = ids
  origins = mobile
  language = i18n.language
  const previews = mobileTitlePreviews(state.sessionList, mobile)
  const titlePreview = (id: string): string | undefined =>
    previews.has(id) ? (previews.get(id) ?? i18n.t("sidebar.mobileImageAttachment")) : undefined
  projected = {
    ...state,
    sessionList: state.sessionList.map((row) => {
      const preview = titlePreview(row.sessionId)
      if (preview === undefined) return row
      const title = state.runStates[row.sessionId]?.title || row.title || preview
      return title === row.title ? row : { ...row, title }
    }),
    runStates: Object.fromEntries(
      ids.flatMap((id) => {
        const record = state.runStates[id]
        if (!record) return []
        const preview = record.reusableDraft ? undefined : titlePreview(id)
        return [[id, record.title || preview === undefined ? record : { ...record, title: preview }]]
      })
    )
  }
  return projected
}

const initial = snapshot()

export const sessionListClient: SessionListClient = {
  get state() {
    return snapshot()
  },
  store: {
    getState: snapshot,
    getInitialState: () => initial,
    setState: (): never => {
      throw new Error("Session list state is read-only")
    },
    subscribe(listener) {
      let previous = snapshot()
      const notify = (): void => {
        const next = snapshot()
        if (next === previous) return
        const before = previous
        previous = next
        listener(next, before)
      }
      const stopState = client.store.subscribe(notify)
      const stopOrder = useActivityOrder.subscribe(notify)
      const stopOrigins = useMobileSessionOrigins.subscribe(notify)
      i18n.on("languageChanged", notify)
      return () => {
        stopState()
        stopOrder()
        stopOrigins()
        i18n.off("languageChanged", notify)
      }
    }
  },
  listSessions: (options): Promise<void> => client.listSessions(options),
  listArchived: (options): Promise<void> => client.listArchived(options),
  renameSession: (id, name): Promise<void> => client.renameSession(id, name),
  fork: (id, cwd): Promise<string> => client.fork(id, cwd),
  archive: (id): Promise<void> => client.archive(id),
  async unarchive(id): Promise<void> {
    try {
      await client.unarchive(id)
    } catch (error) {
      logBackgroundError("session-list/unarchive", errorMessage(error))
      throw error
    }
  },
  delete: (id): Promise<void> => client.delete(id),
  stopSession: (id): Promise<void> => client.stopSession(id, "activity-list"),
  activityReply: (id): Promise<string | null> => client.activityReply(id),
  projectPath: (cwd): string => client.projectPath(cwd)
}
