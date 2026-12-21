// Keep Monaco's automatic layout for ordinary resizes. During a split drag the surrounding
// pane clips the existing view, then removing the width lets Monaco measure the final size.
export function deferEditorResize(container: HTMLElement): () => void {
  const doc = container.ownerDocument
  let drag: { pointerId: number; width: string } | undefined
  const start = (event: PointerEvent): void => {
    if (drag || event.button !== 0 || !(event.target instanceof Element)) return
    if (!event.target.closest(".desktop-shell-divider, .file-workspace-resize")) return
    const width = container.clientWidth
    if (!width) return
    drag = { pointerId: event.pointerId, width: container.style.width }
    container.style.width = `${width}px`
  }
  const restore = (): void => {
    if (!drag) return
    container.style.width = drag.width
    drag = undefined
  }
  const finish = (event: PointerEvent): void => {
    if (drag?.pointerId === event.pointerId) restore()
  }
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  doc.addEventListener("pointerdown", start, options)
  doc.addEventListener("pointerup", finish, options)
  doc.addEventListener("pointercancel", finish, options)
  doc.addEventListener("lostpointercapture", finish, options)
  doc.defaultView?.addEventListener("blur", restore, { signal: listeners.signal })
  return () => {
    listeners.abort()
    restore()
  }
}
