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
export function hasWorkflowTarget(label: string | undefined) {
  return /^(点击|双击|输入|清空|选择|pointer|hover)( · |$)/.test(label ?? "")
}

export interface WorkflowCue {
  x: number
  y: number
  width: number
  height: number
}

async function locateControl(element: Element): Promise<WorkflowCue | null> {
  // Use the actual interaction target, including menu items rendered in a portal.
  const control = element.closest("button, a, [role=menuitem], [role=tab], [role=option], [role=radio]") ?? element
  const initial = control.getBoundingClientRect()
  if (
    initial.top < 0 ||
    initial.bottom > innerHeight ||
    initial.left < 0 ||
    initial.right > innerWidth ||
    !control.contains(document.elementFromPoint(initial.left + initial.width / 2, initial.top + initial.height / 2))
  ) {
    control.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
  }
  await playbackDelay(60)
  const { x, y, width, height } = control.getBoundingClientRect()
  if (!width || !height) return null
  return { x, y, width, height }
}

interface CheckpointState {
  cue: WorkflowCue | null
  title: string
  index: number
  finished: boolean
  error: string | null
}
let state: CheckpointState = { cue: null, title: "", index: 0, finished: false, error: null }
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
  update({ cue: null, title: context.title, index: 0, finished: false, error: null })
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
          () => {
            const pages = context.canvasElement.querySelectorAll("[data-workflow-step]")
            const pending = Array.from(pages).find(
              (page) => page.getAttribute("data-ready") !== "true" || page.hasAttribute("data-error")
            )
            if (pending || pages.length !== config.labels.length)
              throw new Error(pending?.getAttribute("data-error") || "正在准备流程页面")
          },
          // Frames replay sequentially, so longer journeys need more preparation time.
          { timeout: Math.max(25_000, config.labels.length * 10_000) }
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
      const finish = async (element?: Element) => {
        const cue = element ? await locateControl(element) : null
        if (currentGeneration !== generation || context.abortSignal?.aborted) throw stop
        pausePlaybackClock(true)
        update({ finished: true, cue })
        throw stop
      }
      // A control can be resolved only after the preceding interaction and its assertions settle.
      const needsControl = hasWorkflowTarget(config.labels[target + 1])
      const gate = async () => {
        if (currentGeneration !== generation || context.abortSignal?.aborted) throw stop
        // Let React and native editor changes paint before freezing this checkpoint.
        await playbackDelay(80)
        update({ index })
        if (index === target && !needsControl) await finish()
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
        get(events, property, receiver) {
          const value: unknown = Reflect.get(events, property, receiver)
          if (typeof value !== "function") return value
          return async (...args: unknown[]) => {
            await begin()
            if (index === target + 1) {
              const arg = args[0]
              const control =
                property === "pointer" && arg && typeof arg === "object" && "target" in arg ? arg.target : arg
              await finish(control instanceof Element ? control : undefined)
            }
            const result: unknown = await Reflect.apply(value, events, args)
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
