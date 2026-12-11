import { type HistoryNavigationState, nativeTurnId, type Session } from "@alwith/module-chat/client"

// The transcript can change before React retires actions rendered for the previous snapshot.
export function hasForkTurn(
  session: Session | undefined,
  navigation: HistoryNavigationState | undefined,
  turnId: string
): boolean {
  return (
    session !== undefined &&
    (navigation?.turns.some((turn) => turn.turnId === turnId) === true ||
      session.items.some((item) => nativeTurnId(item) === turnId))
  )
}
