import type { Session, SessionSummary } from "@alwith/module-chat/client"
import { ConversationView } from "@alwith/module-chat/conversation"
import { DesktopComposer } from "@alwith/module-chat/desktop"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { ChatHeader } from "@/features/chat/chat-header"
import { useChatHost } from "@/features/chat/chat-host"
import { errorMessage } from "@/lib/background-errors"
import { client, useApp, useSession } from "@/lib/client"
import { runtimeClient } from "@/lib/runtime"

import { heldMachine } from "./machine"

const report = (error: unknown) => void toast.error(errorMessage(error))

function Conversation({ session, onSelect }: { session: Session; onSelect: (row: SessionSummary) => void }) {
  const { t } = useTranslation()
  const own = useChatHost(session.id)
  // The files, the providers and the settings of this computer say nothing of a session that runs elsewhere.
  const host = useMemo(
    () => ({
      ...own,
      providers: undefined,
      filePatchOperation: undefined,
      watchFilePatches: undefined,
      chooseFolder: undefined,
      openSettings: undefined
    }),
    [own]
  )
  return (
    <ConversationView
      session={session}
      client={client}
      host={host}
      onSelectSession={onSelect}
      header={
        <ChatHeader
          title={session.title ?? (session.items.length === 0 ? t("sidebar.newChat") : t("sidebar.untitled"))}
        >
          {null}
        </ChatHeader>
      }
      composer={<DesktopComposer client={client} session={session} />}
    />
  )
}

/** A machine's own window: its sessions beside the one that is open. */
export function MachineWindow() {
  const { t } = useTranslation()
  const machine = heldMachine()
  const connection = useApp((state) => state.connection)
  const sessions = useApp((state) => state.sessionList)
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const session = useSession(selected)

  useEffect(() => {
    void client
      .connect()
      .then(() => client.listSessions())
      .catch(report)
    // The agent is this window's alone: it is let go of when the window goes.
    const closing = getCurrentWebviewWindow().onCloseRequested(async () => {
      client.disconnect()
      await (await runtimeClient()).stop(machine.agentId).catch(() => undefined)
    })
    return () => void closing.then((stop) => stop())
  }, [machine.agentId])

  const run = (work: () => Promise<void>) => {
    setBusy(true)
    void work()
      .catch(report)
      .finally(() => setBusy(false))
  }
  const open = (row: Pick<SessionSummary, "sessionId" | "cwd">) =>
    run(async () => {
      await client.open(row.sessionId, row.cwd)
      setSelected(row.sessionId)
    })
  const reached = connection === "ready"

  return (
    <main className="flex h-dvh bg-background text-foreground">
      <aside className="flex w-64 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border p-2">
        <div className="truncate px-2 py-1 text-sm font-medium" title={machine.name}>
          {machine.name}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!reached || busy}
          onClick={() =>
            run(async () => {
              setSelected(await client.newSession())
              await client.listSessions()
            })
          }
        >
          {t("sidebar.newChat")}
        </Button>
        {sessions
          .filter((row) => !row.archived)
          .map((row) => (
            <Button
              key={row.sessionId}
              variant={row.sessionId === selected ? "secondary" : "ghost"}
              size="sm"
              className="justify-start"
              disabled={!reached || busy}
              title={row.title ?? t("sidebar.untitled")}
              onClick={() => open(row)}
            >
              <span className="truncate">{row.title ?? t("sidebar.untitled")}</span>
            </Button>
          ))}
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        {!reached && (
          <div className="flex items-center justify-between gap-2 px-4 py-2 text-sm" role="status">
            <span>{connection === "connecting" ? t("machine.reaching") : t("machine.notReached")}</span>
            {connection !== "connecting" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  run(async () => {
                    await client.connect()
                    await client.listSessions()
                  })
                }
              >
                {t("connection.reconnect")}
              </Button>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1">
          {session !== null && <Conversation key={session.id} session={session} onSelect={open} />}
        </div>
      </section>
    </main>
  )
}
