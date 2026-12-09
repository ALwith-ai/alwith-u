import { isMac } from "@/lib/platform"

/** Browser-level commands. The native guest claims the same chords before page content. */
const paneCommands = [
  "focus-address",
  "reload",
  "hard-reload",
  "back",
  "forward",
  "stop",
  "find",
  "find-next",
  "find-previous",
  "bookmark",
  "print",
  "view-source"
] as const
export type PaneCommand = (typeof paneCommands)[number]
export type BrowserCommand =
  | PaneCommand
  | "new-tab"
  | "reopen-tab"
  | "new-private-tab"
  | "close-tab"
  | "search-tabs"
  | "previous-tab"
  | "next-tab"
  | "tab-last"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | `tab-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`

const plain: Record<string, BrowserCommand> = {
  KeyL: "focus-address",
  KeyR: "reload",
  KeyT: "new-tab",
  KeyW: "close-tab",
  BracketLeft: "back",
  BracketRight: "forward",
  Period: "stop",
  KeyF: "find",
  KeyD: "bookmark",
  KeyP: "print",
  KeyG: "find-next",
  Equal: "zoom-in",
  Minus: "zoom-out",
  Digit0: "zoom-reset",
  NumpadAdd: "zoom-in",
  NumpadSubtract: "zoom-out",
  Numpad0: "zoom-reset",
  Digit1: "tab-1",
  Digit2: "tab-2",
  Digit3: "tab-3",
  Digit4: "tab-4",
  Digit5: "tab-5",
  Digit6: "tab-6",
  Digit7: "tab-7",
  Digit8: "tab-8",
  Digit9: "tab-last"
}
const shifted: Record<string, BrowserCommand> = {
  KeyR: "hard-reload",
  KeyG: "find-previous",
  KeyT: "reopen-tab",
  KeyN: "new-private-tab",
  KeyA: "search-tabs",
  BracketLeft: "previous-tab",
  BracketRight: "next-tab",
  Equal: "zoom-in"
}

/** Windows tab stepping, beside the bracket chords both platforms share. */
const windowsTabs: Record<string, [BrowserCommand, BrowserCommand]> = {
  Tab: ["next-tab", "previous-tab"],
  PageDown: ["next-tab", "next-tab"],
  PageUp: ["previous-tab", "previous-tab"]
}

/**
 * The command of a key press in the application document; mirrors the native guest filter.
 * Command is the modifier on macOS and Control elsewhere.
 */
export function keyCommand(
  event: {
    code: string
    metaKey: boolean
    ctrlKey: boolean
    altKey: boolean
    shiftKey: boolean
    isComposing?: boolean
  },
  macos = isMac()
): BrowserCommand | undefined {
  const [primary, other] = macos ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey]
  if (!primary || other || event.isComposing) return undefined
  if (macos) {
    // Cmd+Option+U, as Chrome has it; no other chord takes Option.
    if (event.altKey) return event.code === "KeyU" && !event.shiftKey ? "view-source" : undefined
  } else {
    // Control with Alt is AltGr on many layouts and types a character.
    if (event.altKey) return undefined
    if (event.code === "KeyU" && !event.shiftKey) return "view-source"
    const step = windowsTabs[event.code]
    if (step) return step[event.shiftKey ? 1 : 0]
  }
  return (event.shiftKey ? shifted : plain)[event.code]
}

export const isPaneCommand = (command: string): command is PaneCommand =>
  (paneCommands as readonly string[]).includes(command)
