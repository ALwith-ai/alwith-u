import type { ToolItem } from "@alwith/module-chat/client"
import { commands as fsCommands, events as fsEvents } from "@alwith/module-fs/commands"
import { Redo2Icon, Undo2Icon } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { client } from "@/lib/client"
import { text } from "@/lib/text"

import { type FilePatch, filePatches } from "./undo"

type Receipt = Awaited<ReturnType<typeof fsCommands.workspacePatchOperation>>

export function UndoActions({ sessionId, items }: { sessionId: string; items: ToolItem[] }) {
  const { t } = useTranslation()
  const batch = useMemo(() => {
    try {
      return { patches: filePatches(items), error: null }
    } catch {
      return { patches: [], error: t("undo.unsupported") }
    }
  }, [items, t])
  const session = useSyncExternalStore(
    (listener) => client.store.subscribe(listener),
    () => client.state.sessions[sessionId]
  )
  const operationId = JSON.stringify([sessionId, items.map((item) => item.id)])
  // Timeline projections may allocate new arrays without changing any patch content.
  const serializedPatches = JSON.stringify(batch.patches)
  const request = useMemo(
    () => ({ root: session?.cwd ?? "", operationId, patches: JSON.parse(serializedPatches) as FilePatch[] }),
    [session?.cwd, operationId, serializedPatches]
  )
  // Native receipts own state. This cache is only a view and is discarded when the operation changes.
  const [receipt, setReceipt] = useState<{ request: typeof request; value: Receipt } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const generation = useRef(0)
  const running = useRef(false)
  const state = receipt?.request === request ? receipt.value : null
  const refresh = useCallback(
    async (preserveError = false) => {
      const version = ++generation.current
      try {
        const value = await fsCommands.workspacePatchOperation({ ...request, reverse: null })
        if (version !== generation.current) return
        setReceipt({ request, value })
        setLoadFailed(false)
        setError((current) =>
          preserveError ? current : (value.result?.failed?.message ?? value.result?.warning ?? null)
        )
      } catch (failure) {
        if (version !== generation.current) return
        setLoadFailed(true)
        setError(text(failure))
      }
    },
    [request]
  )
  useEffect(() => {
    if (batch.error || !request.root) return
    let disposed = false
    let unlisten: (() => void) | undefined
    setError(null)
    void fsEvents["workspace:change"]
      .listen(({ payload }) => {
        if (payload.subscriptionIds === null && !running.current) void refresh()
      })
      .then((stop) => {
        if (disposed) stop()
        else {
          unlisten = stop
          void refresh()
        }
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setLoadFailed(true)
          setError(text(failure))
        }
      })
    const onFocus = () => {
      if (!running.current) void refresh()
    }
    window.addEventListener("focus", onFocus)
    return () => {
      disposed = true
      generation.current++
      unlisten?.()
      window.removeEventListener("focus", onFocus)
    }
  }, [batch.error, request.root, refresh])
  const blocked = session?.state !== "idle" || session.restoring || session.readOnly
  const run = async (reverse: boolean) => {
    if (running.current || blocked || batch.error || !state || state.interrupted || loadFailed) return
    running.current = true
    setPending(true)
    setError(null)
    const version = ++generation.current
    try {
      const live = client.state.sessions[sessionId]
      if (live?.state !== "idle" || live.restoring || live.readOnly) throw new Error(t("undo.busy"))
      const value = await fsCommands.workspacePatchOperation({ ...request, reverse })
      if (version !== generation.current) return
      setReceipt({ request, value })
      setError(value.result?.failed?.message ?? value.result?.warning ?? null)
    } catch (failure) {
      if (version !== generation.current) return
      setError(text(failure))
      await refresh(true)
    } finally {
      running.current = false
      setPending(false)
    }
  }
  const hasUndone = state?.undone.some(Boolean)
  const hasApplied = !state || state.undone.some((undone) => !undone)
  const disabled = pending || blocked || !!batch.error || !state || state.interrupted || loadFailed
  const description = batch.error ?? (blocked ? t("undo.busy") : undefined)
  const failure = error === state?.result?.failed?.message ? state?.result?.failed : null
  const errorText = failure
    ? t("undo.failed", { count: state?.result?.applied.length ?? 0, detail: failure.message })
    : (error ?? (state?.interrupted ? t("undo.unsupported") : null))
  return (
    <div className="contents" data-undo-actions>
      <div className="flex flex-wrap items-center gap-1">
        {hasApplied || batch.error ? (
          <Button variant="ghost" size="sm" disabled={disabled} title={description} onClick={() => void run(true)}>
            <Undo2Icon className="size-3.5" />
            {t(pending ? "undo.working" : "undo.undo")}
          </Button>
        ) : null}
        {hasUndone ? (
          <Button variant="ghost" size="sm" disabled={disabled} title={description} onClick={() => void run(false)}>
            <Redo2Icon className="size-3.5" />
            {t("undo.reapply")}
          </Button>
        ) : null}
      </div>
      {errorText ? (
        <div
          role="status"
          className="order-last col-span-full max-h-40 min-w-0 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs break-words whitespace-pre-wrap text-muted-foreground"
          data-undo-feedback
        >
          {errorText}
        </div>
      ) : null}
    </div>
  )
}
