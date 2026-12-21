import { expect, test, vi } from "bun:test"

import type { CodexClient } from "@alwith/module-chat/client"
import { createSession } from "@alwith/module-chat/client"
import { isPermissionGranted } from "@tauri-apps/plugin-notification"

import { reportBackgroundError } from "../background-errors"
import { watchForNotifications } from "../notifications"

await vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn()
}))
await vi.mock("../background-errors", () => ({ reportBackgroundError: vi.fn() }))

test("notification failures after a completed turn preserve the session and original error", async () => {
  const session = {
    ...createSession("finished-session", "/tmp"),
    state: "running" as const
  }
  let listener: (state: {
    sessions: Record<string, typeof session | (Omit<typeof session, "state"> & { state: "idle" })>
  }) => void = () => {}
  const client = {
    store: {
      getState: () => ({ sessions: { [session.id]: session } }),
      subscribe: (callback: typeof listener) => {
        listener = callback
        return () => {}
      }
    }
  } as unknown as CodexClient
  const error = {
    code: "permission_denied",
    message: "Notification access failed"
  }
  vi.mocked(isPermissionGranted).mockRejectedValueOnce(error)
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false)
  const stop = watchForNotifications(client)
  try {
    listener({ sessions: { [session.id]: { ...session, state: "idle" } } })
    await vi.waitFor(() =>
      expect(reportBackgroundError).toHaveBeenCalledWith("session-notification/finished-session", error)
    )
  } finally {
    stop()
    focus.mockRestore()
  }
})
