import { expect, test, vi } from "bun:test"

import { createFakeAgent, FakeHubPort } from "@alwith/module-chat/testing"
import type { AttachmentInfo } from "@alwith/module-device/preview"

import { attachWorkspaceDevice } from "@/features/device/draft-attachment"

import { DesktopCodexClient } from "../desktop-client"

await vi.mock("@/features/chat/composer/input-mode-config", () => ({ deleteSessionInputMode: vi.fn() }))

const ownerEnded = new Error("Device owner ended while attachment was being prepared")

test.each(["replace", "discard"] as const)("%s a draft while iPhone Duo is attaching", async (action) => {
  const { app } = createFakeAgent()
  const retiring = Promise.withResolvers<string>()
  const revoked = Promise.withResolvers<void>()
  const client = new DesktopCodexClient(() => Promise.resolve(new FakeHubPort(() => app)), {
    agentId: "codex",
    launch: { engine: "codex" },
    revokeSessionAccess: (id) => {
      retiring.resolve(id)
      return revoked.promise
    }
  })
  try {
    await client.connect()
    const old = await client.prepareDraft("main", "/tmp/duo-project")
    const booting = Promise.withResolvers<AttachmentInfo>()
    const attach = vi.fn((id: string): Promise<AttachmentInfo> => {
      if (id === old) return booting.promise
      return Promise.resolve({
        udid: "duo",
        platform: "ios",
        deviceName: "iPhone Duo",
        systemVersion: "27.2",
        owner: { type: "development_session", id },
        attachedAt: "2026-12-10T00:00:00Z",
        pixelWidth: null,
        pixelHeight: null,
        app: null
      })
    })
    const onHandoffError = vi.fn()
    const connecting = attachWorkspaceDevice(old, attach, onHandoffError)
    const observed = connecting.then(
      (attachment) => ({ attachment }),
      (error: unknown) => ({ error })
    )
    expect(attach.mock.calls).toEqual([[old]])

    const changed =
      action === "replace" ? client.prepareDraft("main", "/tmp/duo-project", null, true) : client.discardDraft("main")
    expect(await retiring.promise).toBe(old)
    booting.reject(ownerEnded)
    await Promise.resolve()
    expect(attach.mock.calls).toEqual([[old]])
    revoked.resolve()
    const successor = await changed
    expect(client.state.draftSessions[old]).toBeUndefined()
    if (action === "replace") {
      expect(successor).not.toBe(old)
      expect(attach.mock.calls).toEqual<unknown>([[old], [successor]])
      expect(await observed).toMatchObject({ attachment: { udid: "duo", owner: { id: successor } } })
    } else {
      expect(attach.mock.calls).toEqual([[old]])
      expect(await observed).toEqual({ error: ownerEnded })
    }
    expect(onHandoffError).not.toHaveBeenCalled()
  } finally {
    revoked.resolve()
    client.disconnect()
  }
})
