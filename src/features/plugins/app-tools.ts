import { z } from "zod"

const appTool = z.object({
  name: z.string(),
  description: z.string(),
  isReadOnly: z.boolean()
})

export type PluginAppTool = z.infer<typeof appTool>

export const appToolsResponse = z.object({
  apps: z.array(z.object({ id: z.string(), toolSummaries: z.array(appTool).nullable() }))
})
