import type { CodexClient } from "@alwith/module-chat/client"

type Client = Pick<CodexClient, "newSession" | "session" | "isDraft" | "close">

export class MobileChatModelUnavailable extends Error {}

export async function createMobileChat(client: Client, cwd: string, model: string | null): Promise<string> {
  const id = await client.newSession(cwd, {
    draft: true,
    meta: { alwith: { inputMode: "chat", draft: true }, codex: { projectId: null } },
    ...(model === null ? {} : { configOptions: [{ configId: "model", type: "id", value: model }] })
  })
  if (model !== null) {
    const option = client.session(id).configOptions.find((option) => option.category === "model")
    if (option?.type !== "select" || option.currentValue !== model) {
      if (!client.isDraft(id)) throw new Error("The mobile session changed during setup")
      await client.close(id)
      throw new MobileChatModelUnavailable("The preferred model is unavailable on this desktop.")
    }
  }
  return id
}
