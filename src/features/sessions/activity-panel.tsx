/**
 * ActivityPanel is U's use of `@alwith/module-chat`'s activity list: which sessions U admits as
 * activity, which of them the user sees (the main selection, the chat window, the browser's quick
 * chat), where a click on a row goes, and the ports of U's own terminals.
 */

import type { SessionSummary } from "@alwith/module-chat/client"
import { ActivityList, HoverInfoAction } from "@alwith/module-chat/session-list"
import { AppWindowIcon, ArrowLeftIcon, GlobeIcon, PictureInPicture2Icon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Pane } from "@/components/alwith-ui/pane"
import { revealBrowserQuickChat, useBrowserQuickChat } from "@/features/browser/quick-chat-state"
import { mergeListeningPorts, useTerminalPorts } from "@/features/terminal/ports"
import { errorMessage } from "@/lib/background-errors"
import { focusChatSession } from "@/lib/chat-window"
import { useChatWindowSurface } from "@/lib/chat-window-state"
import { useApp } from "@/lib/client"

import { useActivityOrder } from "./activity-order"

export function ActivityPanel({
  selectedId,
  onSelect,
  query = ""
}: {
  selectedId: string | null
  onSelect: (sessionRow: SessionSummary) => void
  query?: string
}) {
  const { t } = useTranslation()
  const chatSurface = useChatWindowSurface()
  const browserSurface = useBrowserQuickChat()
  const sessionWindows = useApp((state) => state.sessionWindows)
  const order = useActivityOrder((state) => state.ids)
  const terminalPorts = useTerminalPorts(order)

  const accessory = (sessionId: string) => {
    const surface =
      sessionId === browserSurface.sessionId
        ? "browser"
        : sessionWindows[sessionId] === "chat"
          ? "chat"
          : sessionId === selectedId
            ? "main"
            : null
    if (surface === null) return undefined
    const label =
      surface === "browser"
        ? t("browser.quickChat.activity")
        : t(surface === "chat" ? "navigation.chatWindow" : "navigation.mainWindow", { ns: "common" })
    const Icon = surface === "browser" ? GlobeIcon : surface === "chat" ? PictureInPicture2Icon : AppWindowIcon
    return (
      <span role="img" aria-label={label} title={label}>
        <Icon className="size-3.5 text-muted-foreground" />
      </span>
    )
  }

  return (
    <Pane className="session-list-scroll" viewportClassName="px-0 pb-1">
      <ActivityList
        selectedId={selectedId}
        onSelect={onSelect}
        order={order}
        query={query}
        // Foreground means occupying a visible chat surface, including the separate chat window.
        isForeground={(sessionId) =>
          (chatSurface.visible && sessionId === chatSurface.sessionId) ||
          (browserSurface.visible && sessionId === browserSurface.sessionId)
        }
        onOpen={(sessionRow) => {
          if (revealBrowserQuickChat(sessionRow.sessionId)) return true
          if (sessionWindows[sessionRow.sessionId] !== "chat") return false
          focusChatSession(sessionRow.sessionId).catch((error: unknown) => toast.error(errorMessage(error)))
          return true
        }}
        accessory={accessory}
        rowActions={(sessionRow) =>
          sessionWindows[sessionRow.sessionId] === "chat" ? (
            <HoverInfoAction
              icon={<ArrowLeftIcon />}
              label={t("chatWindow.returnToMain")}
              onClick={() => onSelect(sessionRow)}
            />
          ) : undefined
        }
        listeningPorts={(sessionId, runtime) => mergeListeningPorts(runtime, terminalPorts[sessionId])}
      />
    </Pane>
  )
}
