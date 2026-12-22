import type { ReactNode } from "react"

/** Editable touch surfaces match :focus-visible even when focused by a pointer. */
export function DeviceWorkspaceFrame({ children }: { children: ReactNode }) {
  return (
    <div
      data-device-workspace
      className="h-full min-h-0"
      onPointerDown={({ target }) => {
        if (target instanceof HTMLElement && target.matches("[data-device-touch-surface]:focus")) {
          target.dataset.pointerFocus = ""
        }
      }}
      onBlurCapture={({ target }) => {
        if (target.hasAttribute("data-device-touch-surface")) delete target.dataset.pointerFocus
      }}
    >
      {children}
    </div>
  )
}
