import { isBooleanOption, isSelectOption, type NewSessionOptions, type Session } from "@alwith/module-chat/client"
import { useCallback, useEffect, useRef } from "react"

import { logBackgroundError } from "@/lib/background-errors"
import { client } from "@/lib/client"

type ImageDraft = {
  sourceId: string
  config: Session["configOptions"]
  projectId: string | undefined
  quickChat: boolean
  ready: Promise<string>
}

async function createImageDraft(source: Session, quickChat: boolean, projectId?: string): Promise<string> {
  const configOptions: NonNullable<NewSessionOptions["configOptions"]> = []
  for (const option of source.configOptions) {
    if (isSelectOption(option))
      configOptions.push({ configId: option.configId, type: "id", value: option.currentValue })
    else if (isBooleanOption(option))
      configOptions.push({ configId: option.configId, type: "boolean", value: option.currentValue })
  }
  const options: NewSessionOptions = {
    draft: true,
    meta: { alwith: { draft: true, inputMode: "image" } },
    configOptions
  }
  const id = quickChat
    ? await client.createQuickChat(options)
    : projectId === undefined
      ? await client.newSession(source.cwd, options)
      : await client.createProjectChat(projectId, source.cwd, options)
  const model = source.configOptions.find((option) => option.category === "model" && isSelectOption(option))
  if (model && isSelectOption(model)) {
    const selected = client.session(id).configOptions.find((option) => option.configId === model.configId)
    if (!selected || !isSelectOption(selected) || selected.currentValue !== model.currentValue) {
      await client.delete(id)
      throw new Error("The selected model is unavailable for the image session")
    }
  }
  return id
}

/** The main composer keeps its existing draft; this second ACP draft is hidden until it sends. */
export function useImageDraft(
  source: Session | null,
  quickChat: boolean,
  projectId: string | undefined,
  warm: boolean
) {
  const draft = useRef<ImageDraft | null>(null)
  const discard = useCallback(() => {
    const current = draft.current
    if (current === null) return
    draft.current = null
    void current.ready
      .then(
        async (id) => {
          if (client.state.drafts[id]) await client.delete(id)
        },
        () => {}
      )
      .catch((error: unknown) => logBackgroundError("chat/image-draft/discard", error))
  }, [])

  const prepare = useCallback(
    async (source: Session, quickChat: boolean, projectId: string | undefined): Promise<string> => {
      const current = draft.current
      if (
        current?.sourceId === source.id &&
        current.config === source.configOptions &&
        current.quickChat === quickChat &&
        current.projectId === projectId
      ) {
        const id = await current.ready
        if (draft.current !== current) throw new Error("The image draft changed while it was preparing")
        if (client.state.drafts[id] && client.state.sessions[id]?.attached) return id
      }
      discard()
      const ready = createImageDraft(source, quickChat, projectId)
      draft.current = { sourceId: source.id, config: source.configOptions, quickChat, projectId, ready }
      try {
        return await ready
      } catch (error) {
        if (draft.current?.ready === ready) draft.current = null
        throw error
      }
    },
    [discard]
  )

  const sourceId = source?.id
  const config = source?.configOptions
  useEffect(() => {
    const current = draft.current
    if (
      current !== null &&
      (current.sourceId !== sourceId ||
        current.config !== config ||
        current.quickChat !== quickChat ||
        current.projectId !== projectId)
    )
      discard()
    if (warm && sourceId !== undefined)
      void prepare(client.session(sourceId), quickChat, projectId).catch((error: unknown) =>
        logBackgroundError("chat/image-draft/prepare", error)
      )
  }, [sourceId, config, quickChat, projectId, warm, prepare, discard])

  useEffect(() => discard, [discard])
  return prepare
}
