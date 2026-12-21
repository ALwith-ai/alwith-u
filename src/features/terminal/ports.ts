import { terminalClient } from "@alwith/module-terminal/tauri"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect, useState } from "react"

import { logBackgroundError } from "@/lib/background-errors"

export type TerminalPorts = Readonly<Record<string, readonly number[]>>

/** Native PTY metadata supplements ports without changing Runtime run states. */
export function useTerminalPorts(sessionIds: readonly string[]): TerminalPorts {
  const key = JSON.stringify([...new Set(sessionIds)].toSorted())
  const [ports, setPorts] = useState<TerminalPorts>({})
  useEffect(() => {
    setPorts({})
    const ids = JSON.parse(key) as string[]
    if (!isTauri() || ids.length === 0) return
    let disposed = false
    const stop = terminalClient.subscribePorts(
      ids,
      (result) => {
        if (!disposed) setPorts(Object.fromEntries(result.map(({ sessionId, ports }) => [sessionId, ports])))
      },
      (error) => {
        if (!disposed) logBackgroundError("terminal/listening-ports", error)
      }
    )
    return () => {
      disposed = true
      stop()
    }
  }, [key])
  return ports
}

export function mergeListeningPorts(runtime: readonly number[], terminal: readonly number[] = []): number[] {
  return [...new Set([...runtime, ...terminal])].toSorted((a, b) => a - b)
}
