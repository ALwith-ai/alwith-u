import { expect, test } from "bun:test"
import { runInNewContext } from "node:vm"

const script = await Bun.file(
  new URL("../../../src-tauri/patches/tauri/scripts/ipc-protocol.js", import.meta.url)
).text()
const ipc = script
  .replace("__TEMPLATE_invoke_key__", '"test"')
  .replace("__RAW_process_ipc_message_fn__", '() => ({ contentType: "application/json", data: "{}" })')
  .replace("__TEMPLATE_os_name__", '"macos"')
  .replace("__TEMPLATE_fetch_channel_data_command__", '""')

async function dispatch(command: string, response: Response) {
  const logs: string[] = []
  const internals = {
    invoke: (_command: string, entry: { message: string }) => {
      logs.push(entry.message)
      return Promise.resolve()
    },
    convertFileSrc: (path: string) => `http://ipc.localhost/${path}`,
    runCallback: (_id: number, _data: unknown) => {}
  }
  const callback = new Promise<{ id: number; data: unknown }>((resolve) => {
    internals.runCallback = (id, data) => resolve({ id, data })
  })
  runInNewContext(ipc, {
    window: { __TAURI_INTERNALS__: internals },
    fetch: () => Promise.resolve(response),
    Headers,
    TextDecoder,
    console
  })
  const bridge = internals as typeof internals & { postMessage: (message: unknown) => void }
  bridge.postMessage({ cmd: command, callback: 1, error: 2, payload: { privateValue: "request-secret" } })
  return { ...(await callback), logs }
}

test("browser control IPC records the failed metadata and retains the rejected bytes", async () => {
  const body = new TextEncoder().encode("response-secret")
  const headers = { "Content-Type": "application/octet-stream" }
  const { id, data, logs } = await dispatch("web_automation_controls", new Response(body, { status: 200, headers }))

  expect(id).toBe(2)
  expect(data).toEqual(body.buffer)
  expect(logs).toEqual([
    '[ipc/web_automation_controls] {"status":200,"tauriResponse":null,"contentType":"application/octet-stream","responseType":"ArrayBuffer","responseBytes":15}'
  ])
})

test("browser control IPC preserves structured errors and logs neither successes nor unrelated failures", async () => {
  const headers = { "Content-Type": "application/json" }
  const body = '{"message":"Bad controls"}'
  const failure = await dispatch("web_automation_controls", new Response(body, { headers }))
  expect(failure.id).toBe(2)
  expect(failure.data).toEqual({ message: "Bad controls" })
  expect(failure.logs[0]).toContain('"responseType":"Object"')
  expect(failure.logs[0]).not.toContain("Bad controls")
  const success = await dispatch(
    "web_automation_controls",
    new Response(body, { headers: { ...headers, "Tauri-Response": "ok" } })
  )
  expect(success).toEqual({ id: 1, data: { message: "Bad controls" }, logs: [] })
  const unrelated = await dispatch("unrelated", new Response(body, { headers }))
  expect(unrelated).toEqual({ id: 2, data: { message: "Bad controls" }, logs: [] })
})
