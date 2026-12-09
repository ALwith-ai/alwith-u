import { type DraftPort, RevisionDraft } from "@alwith/module-voice/chat"
import { cn } from "cn"
import { ArrowUp, Loader2Icon } from "lucide-react"
import { type CSSProperties, useId, useLayoutEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { VoiceButton } from "@/features/voice/voice-button"

export function PointRemarkInput({
  style,
  sending,
  say,
  send,
  cwd,
  className,
  onSend
}: {
  style?: CSSProperties
  sending: boolean
  say: string
  send: string
  cwd: () => Promise<string>
  className?: string
  onSend: (text: string) => void
}) {
  const target = useId()
  const input = useRef<HTMLInputElement>(null)
  const cancelVoice = useRef<(() => void) | null>(null)
  const [revision] = useState(() => new RevisionDraft(target, "", [0, 0]))
  const [text, setText] = useState("")
  const nextSelection = useRef<readonly [number, number] | null>(null)
  const [draft] = useState<DraftPort>(() => ({
    read: () => revision.read(),
    compareAndSet: (expected, value, selection) => {
      const updated = revision.compareAndSet(expected, value, selection)
      if (updated) {
        nextSelection.current = selection
        setText(value)
      }
      return updated
    }
  }))
  useLayoutEffect(() => {
    const selection = nextSelection.current
    nextSelection.current = null
    if (selection) input.current?.setSelectionRange(...selection)
  }, [text])

  return (
    <form
      className={cn("flex items-center gap-1 rounded-full border bg-popover p-1 shadow-lg", className)}
      style={style}
      onSubmit={(event) => {
        event.preventDefault()
        const words = revision.read().text.trim()
        if (sending || words === "") return
        cancelVoice.current?.()
        onSend(words)
      }}
    >
      <Input
        ref={input}
        autoFocus
        value={text}
        disabled={sending}
        aria-label={say}
        placeholder={say}
        onChange={({ currentTarget }) => {
          const { value, selectionStart, selectionEnd } = currentTarget
          revision.edit(value, [selectionStart ?? value.length, selectionEnd ?? value.length])
          setText(value)
        }}
        onSelect={({ currentTarget }) => {
          const { value, selectionStart, selectionEnd } = currentTarget
          const current = revision.read()
          if (current.text !== value || selectionStart === null || selectionEnd === null) return
          if (current.selection[0] !== selectionStart || current.selection[1] !== selectionEnd) {
            revision.edit(value, [selectionStart, selectionEnd])
          }
        }}
        className="h-8 min-w-0 flex-1 border-0 bg-transparent px-2 shadow-none focus-visible:border-0 focus-visible:ring-0 dark:bg-transparent"
      />
      <VoiceButton draft={draft} cwd={cwd} enabled={!sending} cancelRef={cancelVoice} dictationOnly />
      <Button
        type="submit"
        size="icon-sm"
        className="rounded-full"
        aria-label={send}
        aria-busy={sending}
        disabled={sending || text.trim() === ""}
      >
        {sending ? <Loader2Icon className="animate-spin" /> : <ArrowUp />}
      </Button>
    </form>
  )
}
