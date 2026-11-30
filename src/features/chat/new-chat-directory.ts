import { type ProjectContext, QUICK_CHATS_GROUP, sessionGroup } from "@alwith/module-chat/client"

/** Preserve directory intent until the server's project context is available. */
export function newChatDirectory(
  cwd: string | null,
  context: ProjectContext | null,
  projectId?: string | null
): string | null {
  return cwd !== null && context && sessionGroup(context, { cwd, projectId }).id === QUICK_CHATS_GROUP ? null : cwd
}
