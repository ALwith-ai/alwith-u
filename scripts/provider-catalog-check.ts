// Exercise provider routing against real isolated Codex processes and a local Responses fixture.
import assert from "node:assert/strict"
import { resolve } from "node:path"

import { startTestRuntime } from "@alwith/api/node"
import { CodexClient, isAuthenticationRequired, textOf } from "@alwith/module-chat/client"

import { staged, stagedCodexEngine } from "./lib/runtime"

const requests: { model: string; path: string }[] = []
// The fixture rejects every request whose newest user message is this prompt. A one-shot flag would be
// consumed by whichever request arrives first, and Codex also sends requests of its own between turns.
const FAILING_PROMPT = "Exercise provider failure"
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const path = new URL(request.url).pathname
    if (path.endsWith("/models"))
      return Response.json({
        data: [
          { id: "deepseek-flash", label: "DeepSeek", description: null },
          { id: "alternate-model", label: "Alternate", description: null }
        ]
      })
    const body = (await request.json()) as { model: string; input?: unknown }
    requests.push({ model: body.model, path })
    const newest = Array.isArray(body.input)
      ? (body.input as { role?: unknown }[]).findLast((item) => item.role === "user")
      : undefined
    if (newest !== undefined && JSON.stringify(newest).includes(FAILING_PROMPT)) {
      return Response.json({ error: { message: "Intentional provider failure" } }, { status: 400 })
    }
    const id = `resp_${crypto.randomUUID()}`
    const item = {
      type: "message",
      id: `msg_${crypto.randomUUID()}`,
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: "PROVIDER_OK", annotations: [] }]
    }
    const response = {
      id,
      object: "response",
      status: "completed",
      model: body.model,
      output: [item],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
    }
    const events = [
      { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
      { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
      {
        type: "response.content_part.added",
        output_index: 0,
        item_id: item.id,
        content_index: 0,
        part: { type: "output_text", text: "", annotations: [] }
      },
      { type: "response.output_text.delta", output_index: 0, item_id: item.id, content_index: 0, delta: "PROVIDER_OK" },
      { type: "response.output_text.done", output_index: 0, item_id: item.id, content_index: 0, text: "PROVIDER_OK" },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response }
    ]
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" }
    })
  }
})

const runtime = await startTestRuntime({ binary: staged("alwith-runtime"), engines: { codex: stagedCodexEngine() } })
const client = new CodexClient(() => Promise.resolve(runtime.client), {
  agentId: "codex",
  launch: { engine: "codex" },
  resolveModel: (model) => Promise.resolve(model ?? gateway("one"))
})
const ids: string[] = []
const catalog = resolve(runtime.workspace, "models.json")
const source = (await Bun.file(
  resolve(import.meta.dirname, "../node_modules/@alwith/module-chat/assets/catalogs/deepseek/models.json")
).json()) as {
  models: Record<string, unknown>[]
}
await Bun.write(
  catalog,
  JSON.stringify({ models: [...source.models, { ...source.models[0], slug: "alternate-model" }] })
)
const gateway = (provider: string, model = "deepseek-flash") => `gateway:${provider}:${model}`
async function reply(id: string, label: string) {
  const previous = client.session(id).items.length
  const sent = requests.length
  await client.prompt(id, [{ type: "text", text: "Reply with PROVIDER_OK" }])
  const deadline = Date.now() + 20_000
  // The session is idle before the turn starts as well as after it; only this turn's own answer ends the wait.
  const answered = () =>
    client
      .session(id)
      .items.slice(previous)
      .some((item) => item.kind === "assistant" && textOf(item.content).includes("PROVIDER_OK"))
  while (client.session(id).state !== "idle" || !answered()) {
    if (client.session(id).state === "idle" && client.session(id).lastStopReason === "error" && requests.length > sent)
      throw new Error(`${label}: ${JSON.stringify(client.session(id).error)}`)
    if (Date.now() > deadline) throw new Error(`${label}: timed out`)
    await Bun.sleep(20)
  }
  if (client.session(id).lastStopReason !== "end_turn")
    throw new Error(`${label}: ${JSON.stringify(client.session(id).error)}`)
  // Codex also sends requests of its own between turns, so the turn is the request of the selected model.
  const selected = String(client.session(id).configOptions.find((option) => option.category === "model")?.currentValue)
  const [, connection, model] = selected.split(":")
  const request = requests
    .slice(sent)
    .find((entry) => entry.path === `/${connection}/responses` && entry.model === decodeURIComponent(model ?? ""))
  if (request === undefined)
    throw new Error(`${label}: no request reached ${selected}: ${JSON.stringify(requests.slice(sent))}`)
  console.log(`PASS ${label}: ${JSON.stringify({ request, selected })}`)
}
try {
  await client.connect()
  for (const id of ["one", "two"]) {
    await runtime.client.acpRequest("codex", "providers/set", {
      providerId: "openai",
      apiType: "openai",
      baseUrl: `${server.url}${id}/`,
      _meta: {
        codex: {
          id,
          name: id,
          mode: "catalog",
          bearerToken: "local-fixture",
          modelCatalog: catalog
        },
        alwith: {
          models: [
            { id: "deepseek-flash", label: "DeepSeek", description: null },
            { id: "alternate-model", label: "Alternate", description: null }
          ]
        }
      }
    })
  }
  const id = await client.newSession(runtime.workspace, gateway("one"))
  ids.push(id)
  await reply(id, "cold start without Codex account")
  if (!process.argv.includes("--recovery-only")) {
    await client.prompt(id, [{ type: "text", text: FAILING_PROMPT }])
    const failedDeadline = Date.now() + 20_000
    while (client.session(id).state !== "idle" || client.session(id).lastStopReason !== "error") {
      if (Date.now() > failedDeadline) throw new Error("Failed turn did not settle")
      await Bun.sleep(20)
    }
    if (client.session(id).lastStopReason !== "error") throw new Error("Expected the fixture failure")
    await client.setConfig(id, "model", gateway("two"))
    await reply(id, "switch after a failed native turn")
    for (const model of [gateway("two"), gateway("one"), gateway("one", "alternate-model"), gateway("two")]) {
      await client.setConfig(id, "model", model)
      await reply(id, `switch to ${model}`)
    }
    await client.close(id)
    await client.open(id, runtime.workspace)
    await reply(id, "reopen gateway session without Codex account")
    const defaultId = await client.newSession(runtime.workspace)
    ids.push(defaultId)
    await reply(defaultId, "configured default without Codex account")
    const draft = await client.prepareDraft("main", runtime.workspace)
    ids.push(draft)
    const replacement = await client.prepareDraft("main", runtime.workspace, gateway("two"))
    ids.push(replacement)
    await reply(replacement, "switch unsent draft between providers")
  }

  // A fresh adapter has no registered gateway; recover the persisted chat explicitly.
  for (const session of Object.values(client.state.sessions)) {
    if (session.attached) await client.close(session.id)
  }
  await runtime.client.stop("codex")
  // The stop command only acknowledges the request; the agent is gone when the registry no longer lists it.
  const exitDeadline = Date.now() + 10_000
  while ((await runtime.client.agents()).some((agent) => agent.agentId === "codex")) {
    if (Date.now() > exitDeadline) throw new Error("The stopped agent is still registered")
    await Bun.sleep(20)
  }
  client.disconnect()
  const restored = new CodexClient(() => Promise.resolve(runtime.client), {
    agentId: "codex",
    launch: { engine: "codex" }
  })
  try {
    await restored.connect()
    await restored.open(id, runtime.workspace)
    assert.equal(isAuthenticationRequired(restored.session(id).error?.error), true)
    const users = restored.session(id).items.filter((item) => item.kind === "user").length
    const sent = requests.length
    await runtime.client.acpRequest("codex", "providers/set", {
      providerId: "openai",
      apiType: "openai",
      baseUrl: `${server.url}two/`,
      _meta: {
        codex: {
          id: "two",
          name: "two",
          mode: "catalog",
          bearerToken: "local-fixture",
          modelCatalog: catalog
        },
        alwith: { models: [{ id: "deepseek-flash", label: "DeepSeek", description: null }] }
      }
    })
    await restored.resumeModel(id, gateway("two"))
    assert.equal(restored.session(id).attached, true)
    assert.equal(restored.session(id).error, null)
    assert.equal(restored.session(id).items.filter((item) => item.kind === "user").length, users)
    assert.equal(requests.length, sent)
    await restored.prompt(id, [{ type: "text", text: "Reply with PROVIDER_OK after recovery" }])
    const deadline = Date.now() + 20_000
    while (requests.length === sent || restored.session(id).state !== "idle") {
      if (Date.now() > deadline) throw new Error("Recovered gateway reply timed out")
      await Bun.sleep(20)
    }
    assert.equal(restored.session(id).lastStopReason, "end_turn")
    assert.equal(requests.at(-1)?.path, "/two/responses")
    assert.equal(restored.session(id).items.filter((item) => item.kind === "user").length, users + 1)
    console.log(
      "PASS explicit gateway recovery after adapter restart: same session and history, no ChatGPT login or prompt resend; subsequent gateway turn completes"
    )
  } finally {
    restored.disconnect()
  }
} finally {
  for (const id of ids) await client.delete(id).catch(() => {})
  client.disconnect()
  await runtime.dispose()
  await server.stop(true)
}
