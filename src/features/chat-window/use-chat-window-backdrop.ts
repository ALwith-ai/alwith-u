import { getCurrentWindow } from "@tauri-apps/api/window"
import { useCallback, useEffect, useRef } from "react"

import { commands } from "@/bindings"
import { logBackgroundError } from "@/lib/background-errors"

/**
 * Keeps the native backdrop in step with the transparency preference. The corner radius is
 * given in CSS pixels and converted to native points, so page zoom and display scale changes
 * keep the glass aligned with the shell. A null radius clears the backdrop.
 */
export function useChatWindowBackdrop(transparent: boolean, cornerRadius: number): () => Promise<void> {
  const pending = useRef(Promise.resolve())
  const sync = useRef<() => Promise<void>>(null)
  useEffect(() => {
    const currentWindow = getCurrentWindow()
    let cancelled = false
    let applied: number | null | undefined
    // Requests are applied in order so a late response cannot restore an older state.
    const apply = async (): Promise<void> => {
      if (cancelled) return
      // devicePixelRatio includes page zoom; scaleFactor is the display scale alone.
      const radius = transparent ? (cornerRadius * window.devicePixelRatio) / (await currentWindow.scaleFactor()) : null
      if (cancelled || radius === applied) return
      await commands.setChatWindowBackdrop(radius)
      applied = radius
    }
    const enqueue = () => {
      pending.current = pending.current.then(apply, apply)
      return pending.current
    }
    sync.current = enqueue
    const schedule = (): void => {
      void enqueue().catch((error: unknown) => logBackgroundError("chat-window/backdrop", error))
    }
    schedule()
    // Page zoom changes devicePixelRatio and fires resize; moving between displays changes the scale.
    window.addEventListener("resize", schedule)
    const scaleListener = currentWindow.onScaleChanged(schedule)
    return () => {
      cancelled = true
      sync.current = null
      window.removeEventListener("resize", schedule)
      void scaleListener.then((unlisten) => unlisten())
    }
  }, [transparent, cornerRadius])
  return useCallback(async () => {
    const enqueue = sync.current
    if (!enqueue) throw new Error("Chat window backdrop is not mounted")
    await enqueue()
    if (enqueue !== sync.current) await pending.current
  }, [])
}
