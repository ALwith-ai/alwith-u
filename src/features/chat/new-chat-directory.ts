import {
  type AppState,
  type DraftOwner,
  type ProjectContext,
  QUICK_CHATS_GROUP,
  sessionGroup
} from "@alwith/module-chat/client"

/** A draft's picker is authoritative while its previous session is being replaced. */
export function newChatProjectId(
  state: AppState,
  owner: DraftOwner,
  selectedId: string | null,
  selectedProjectId: string | undefined
): string | undefined {
  if (
    selectedId === null ||
    state.draftSessions[selectedId] === owner ||
    (!state.sessions[selectedId] && Object.values(state.draftSessions).includes(owner))
  )
    return selectedProjectId
  return state.sessionList.find((row) => row.sessionId === selectedId)?.projectId ?? undefined
}

/** Preserve directory intent until the server's project context is available. */
export function newChatDirectory(
  cwd: string | null,
  context: ProjectContext | null,
  projectId?: string | null
): string | null {
  return cwd !== null && context && sessionGroup(context, { cwd, projectId }).id === QUICK_CHATS_GROUP ? null : cwd
}
