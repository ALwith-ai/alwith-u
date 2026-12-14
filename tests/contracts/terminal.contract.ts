/** Identical application-terminal contract on CEF and Wry. No agent or user profile is created. */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { TerminalOutput } from "@alwith/module-terminal"
import { afterAll, beforeAll, describe, test } from "vitest"

import { ipc, ui, waitFor } from "./lib/app"

const sessionId = `terminal-contract-${crypto.randomUUID()}`
const inApplication = (source: string) =>
  ui(`(() => {
  const script = document.createElement('script')
  script.textContent = ${JSON.stringify(source)}
  document.body.append(script)
  script.remove()
  return true
})()`) as Promise<boolean>
async function expectError(method: string, params: Record<string, unknown>, code: string) {
  const args = { method, params: { sessionId, ...params } }
  await inApplication(`(() => {
    const data = document.documentElement.dataset
    delete data.terminalCode
    window.__TAURI_INTERNALS__.invoke('plugin:alwith-terminal|request', ${JSON.stringify(args)})
      .then(() => { data.terminalCode = 'UNEXPECTED_SUCCESS' }, error => { data.terminalCode = error.code ?? JSON.stringify(error) })
  })()`)
  const actual = await waitFor(
    () => ui("document.documentElement.dataset.terminalCode || ''") as Promise<string>,
    `${method} did not settle`
  )
  assert.equal(actual, code)
}
const call = <T>(method: string, params: Record<string, unknown> = {}) =>
  ipc("plugin:alwith-terminal|request", {
    method,
    params: { sessionId, ...params }
  }) as Promise<T>
type Snapshot = {
  terminalId: string
  generation: number
  state: string
  text: string
  viewLease?: string
}
describe("application terminals", () => {
  let cwd: string
  beforeAll(async () => {
    cwd = await mkdtemp(join(tmpdir(), "alwith-terminal-"))
  })
  afterAll(async () => {
    await call("closeSession")
    await rm(cwd, { recursive: true, force: true })
  })
  test("a leased view receives ordered output and stops on detach without stopping the PTY", async () => {
    const terminalId = "stream"
    const viewLease = crypto.randomUUID()
    await call("start", { terminalId, cwd, interactive: false })
    const attached = await call<Snapshot & { sequence: number; outputCursor: number }>("attachView", {
      terminalId,
      viewLease
    })
    const params = {
      sessionId,
      terminalId,
      viewLease,
      kind: "output",
      generation: attached.generation,
      sequence: attached.sequence,
      outputCursor: attached.outputCursor
    }
    try {
      const watch = `(() => {
        const api = window.__TAURI_INTERNALS__
        const stream = document.documentElement.dataset
        const callback = api.transformCallback(({message, end}) => {
          if (end) api.unregisterCallback(callback)
          else stream.terminalEvent = JSON.stringify(message)
        })
        api.invoke('plugin:alwith-terminal|request', {method:'watch', params:${JSON.stringify(params)}, events:'__CHANNEL__:' + callback})
          .then(id => { stream.terminalId = id }, error => { stream.terminalError = JSON.stringify(error) })
      })()`
      await inApplication(watch)
      const receive = () =>
        ui(`(() => {
        const stream = document.documentElement.dataset
        const event = JSON.parse(stream.terminalEvent || 'null')
        delete stream.terminalEvent
        return event
      })()`) as Promise<(TerminalOutput & { closed?: false }) | { closed: true } | null>
      const subscription = await waitFor<string>(async () => {
        const error = String(await ui("document.documentElement.dataset.terminalError || ''"))
        if (error) throw Error(error)
        return String(await ui("document.documentElement.dataset.terminalId || ''"))
      }, "terminal subscription did not open")
      try {
        await call("write", { terminalId, data: "printf 'pushed-%s\\n' output\n" })
        let cursor = attached.outputCursor
        let output = ""
        await waitFor(async () => {
          const event = await receive()
          if (!event) return false
          assert.ok(!event.closed)
          assert.equal(event.from, cursor)
          assert.equal(event.terminalId, terminalId)
          const bytes = Buffer.from(event.data, "base64")
          output += bytes.toString()
          cursor += bytes.length
          assert.equal(event.to, cursor)
          await call("ack", { subscription })
          return output.includes("pushed-output")
        }, "no incremental PTY output")
        await call("detach", { terminalId, viewLease })
        await waitFor(async () => {
          const event = await receive()
          if (event?.closed) return true
          if (event) await call("ack", { subscription })
          return false
        }, "detached stream did not close")
        assert.equal((await call<Snapshot>("snapshot", { terminalId })).state, "running")
      } finally {
        await call("unwatch", { subscription })
      }
    } finally {
      await call("close", { terminalId })
      await ui(
        "['terminalEvent','terminalId','terminalError'].every(key => delete document.documentElement.dataset[key])"
      )
    }
  })
  test("headless output, identities and view gates do not depend on frontend listeners", async () => {
    const capabilities = await call<{
      headless: boolean
      interactiveView: boolean
    }>("capabilities")
    assert.equal(capabilities.headless, true)
    await call("start", {
      terminalId: "one",
      cwd,
      command: "echo terminal-contract-ready",
      interactive: false
    })
    await call("start", { terminalId: "two", cwd, interactive: false })
    await waitFor(
      async () => (await call<Snapshot>("snapshot", { terminalId: "one" })).text.includes("terminal-contract-ready"),
      "headless output did not arrive"
    )
    assert.equal((await call<Snapshot[]>("list")).length, 2)
    await expectError("snapshot", { sessionId: "another-chat", terminalId: "one" }, "SESSION_MISMATCH")
    if (capabilities.interactiveView) {
      const attached = await call<Snapshot>("attachView", {
        terminalId: "one",
        viewLease: "lease"
      })
      assert.equal(attached.generation, 1)
      await call("detach", { terminalId: "one", viewLease: "lease" })
      assert.equal((await call<Snapshot>("snapshot", { terminalId: "one" })).state, "running")
    } else {
      await expectError("attachView", { terminalId: "one", viewLease: "lease" }, "CAPABILITY_UNSUPPORTED")
      await expectError("register", { terminalId: "view", cwd, interactive: true }, "CAPABILITY_UNSUPPORTED")
    }
    await call("stop", { terminalId: "one", generation: 1 })
    const restarted = await call<Snapshot>("restart", {
      terminalId: "one",
      generation: 1
    })
    assert.equal(restarted.generation, 2)
    await expectError("write", { terminalId: "one", generation: 1, data: "bad" }, "STALE_GENERATION")
    await expectError("shutdown", {}, "METHOD_NOT_FOUND")
  })
})
