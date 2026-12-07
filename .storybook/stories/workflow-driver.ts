import type { ReactStory, ReactTypes } from "@storybook/react-vite"
import type { LoaderFunction, Parameters, StoryAnnotations } from "storybook/internal/types"
import { expect, waitFor, within } from "storybook/test"

import {
  disposePlaybackClock,
  installPlaybackClock,
  pausePlaybackClock,
  playbackDelay
} from "../fixtures/playback-clock"
import { preparePreview } from "../fixtures/prepare"
export interface WorkflowConfig {
  labels: string[]
  target: number | null
  id: string
}
interface CheckpointState {
  title: string
  index: number
  finished: boolean
  error: string | null
}
let state: CheckpointState = { title: "", index: 0, finished: false, error: null }
const listeners = new Set<() => void>()
let generation = 0
let beforeAction: (() => Promise<void>) | null = null
let checkpoint: (() => Promise<void>) | null = null
const stop = new Error("workflow checkpoint")
function update(next: Partial<CheckpointState>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}
export const playback = {
  snapshot: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
}
function isWorkflowConfig(value: unknown): value is WorkflowConfig {
  return (
    typeof value === "object" &&
    value !== null &&
    "labels" in value &&
    Array.isArray(value.labels) &&
    value.labels.every((label) => typeof label === "string") &&
    "target" in value &&
    (value.target === null || typeof value.target === "number") &&
    "id" in value &&
    typeof value.id === "string"
  )
}
/** Storybook parameters are untyped; validate the configuration that workflowStory stored. */
export function workflowConfig(parameters: Parameters): WorkflowConfig {
  const config: unknown = parameters.workflow
  if (!isWorkflowConfig(config)) throw new Error("Workflow story parameters are missing")
  return config
}
export function workflowTarget(config: WorkflowConfig): number | null {
  const value = new URLSearchParams(window.location.search).get("workflowStep")
  if (value === null) return import.meta.env.STORYBOOK_TEST ? 0 : config.target
  const target = Number(value)
  if (!/^\d+$/.test(value) || target < 0 || target >= config.labels.length)
    throw new Error(`Invalid workflow checkpoint: ${value}`)
  return target
}
export const prepareWorkflow: LoaderFunction = async (context) => {
  generation++
  checkpoint = null
  beforeAction = null
  disposePlaybackClock()
  update({ title: context.title, index: 0, finished: false, error: null })
  await preparePreview(context)
  if (!import.meta.env.STORYBOOK_TEST && workflowTarget(workflowConfig(context.parameters)) !== null)
    installPlaybackClock()
  return {}
}
export async function workflowAction(_label: string, action: () => unknown) {
  await beforeAction?.()
  await action()
  await checkpoint?.()
}
/** Derives the workflow diagram story from a source interaction story of another meta. */
export function workflowStory<T extends ReactTypes, TInput extends StoryAnnotations<T, T["args"]>>(
  source: ReactStory<T, TInput>,
  config: WorkflowConfig
): StoryAnnotations<T, T["args"]> {
  const play = source.input.play
  return {
    ...source.input,
    name: "完整流程图",
    parameters: { ...source.input.parameters, workflow: config },
    play: async (context) => {
      const target = workflowTarget(config)
      if (target === null) {
        // Each embedded page owns its source components, stores, portals and timers.
        await waitFor(
          async () => {
            const pages = context.canvasElement.querySelectorAll("[data-workflow-step]")
            await expect(pages).toHaveLength(config.labels.length)
            for (const page of pages) {
              await expect(page.getAttribute("data-error")).toBeNull()
              await expect(page.getAttribute("data-ready")).toBe("true")
            }
          },
          { timeout: 25_000 }
        )
        return
      }
      if (import.meta.env.STORYBOOK_TEST) {
        // Exercise each journey once with its complete assertions. Diagram layout and
        // iframe checkpoint isolation are covered by verify-player.mjs against the build.
        const page = context.canvasElement.querySelector<HTMLElement>("#workflow-page")!
        await play?.({ ...context, canvasElement: page, canvas: within(page) })
        return
      }
      const currentGeneration = generation
      let index = 0
      const gate = async () => {
        if (currentGeneration !== generation || context.abortSignal?.aborted) throw stop
        // Let React and native editor changes paint before freezing this checkpoint.
        await playbackDelay(80)
        update({ index })
        if (index === target) {
          pausePlaybackClock(true)
          update({ finished: true })
          throw stop
        }
        index++
      }
      let started = false
      const begin = async () => {
        if (started) return
        started = true
        await gate()
      }
      beforeAction = begin
      checkpoint = gate
      const userEvent = new Proxy(context.userEvent, {
        get(target, property, receiver) {
          const value: unknown = Reflect.get(target, property, receiver)
          if (typeof value !== "function") return value
          return async (...args: unknown[]) => {
            await begin()
            const result: unknown = await Reflect.apply(value, target, args)
            if (property === "type" && args[0] instanceof HTMLElement && args[0].closest("[data-chat-search]")) {
              await waitFor(() => expect(CSS.highlights.get("chat-search-current")?.size ?? 0).toBeGreaterThan(0))
            }
            await gate()
            return result
          }
        }
      })
      try {
        const page = context.canvasElement.querySelector<HTMLElement>("#workflow-page")!
        if (play)
          await play({
            ...context,
            canvasElement: page,
            canvas: within(page),
            userEvent
          })
        await begin()
        if (config.labels.length > 1) await gate()
        throw new Error(`Missing workflow page ${target + 1}`)
      } catch (error) {
        if (error !== stop) {
          update({ error: error instanceof Error ? error.message : String(error) })
          throw error
        }
      } finally {
        if (currentGeneration === generation) {
          checkpoint = null
          beforeAction = null
        }
      }
    }
  }
}
