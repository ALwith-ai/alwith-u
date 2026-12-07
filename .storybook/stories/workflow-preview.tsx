import "./workflow-player.css"
import { type ComponentType, memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { buildArgsParam } from "storybook/internal/router"

import { ProductPreview, type ProductPreviewProps } from "./product-preview"
import { playback, type WorkflowConfig, workflowTarget } from "./workflow-driver"

const pageWidth = 1200
const pageHeight = 760
function checkpointUrl(
  config: WorkflowConfig,
  index: number,
  args: ProductPreviewProps,
  globals: Record<string, unknown>
) {
  const base = import.meta.env.STORYBOOK_TEST ? "http://127.0.0.1:6007/" : window.location.href
  const url = new URL("iframe.html", base)
  url.searchParams.set("args", buildArgsParam({}, args))
  url.searchParams.set("globals", buildArgsParam({}, globals))
  url.searchParams.set("id", `${config.id}--sequence`)
  url.searchParams.set("viewMode", "story")
  url.searchParams.set("workflowStep", String(index))
  return url.href
}

interface CheckpointMessage {
  type: "workflow-checkpoint"
  id: string
  target: number
  finished: boolean
  error: string | null
}
function isStorybookChannelMessage(data: unknown) {
  if (typeof data === "string") return /"key"\s*:\s*"storybook-channel"/.test(data)
  return typeof data === "object" && data !== null && "key" in data && data.key === "storybook-channel"
}
function isCheckpointMessage(data: unknown): data is CheckpointMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    "type" in data &&
    data.type === "workflow-checkpoint" &&
    "id" in data &&
    typeof data.id === "string" &&
    "target" in data &&
    typeof data.target === "number" &&
    "finished" in data &&
    typeof data.finished === "boolean" &&
    "error" in data &&
    (data.error === null || typeof data.error === "string")
  )
}

const WorkflowStep = memo(function WorkflowStep({
  config,
  index,
  args,
  globals,
  active,
  onSettled
}: {
  config: WorkflowConfig
  index: number
  args: ProductPreviewProps
  globals: Record<string, unknown>
  active: boolean
  onSettled: (index: number) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [result, setResult] = useState<{ ready: boolean; error: string | null }>({ ready: false, error: null })
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.2)
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width && contentRect.height)
        setScale(Math.min(contentRect.width / pageWidth, contentRect.height / pageHeight))
    })
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    function receive(event: MessageEvent<unknown>) {
      const current = frame.current
      if (!current) return
      if (event.source !== current.contentWindow || event.origin !== new URL(current.src).origin) return
      // Nested previews must not send navigation or global updates into the outer Storybook manager.
      if (isStorybookChannelMessage(event.data)) {
        event.stopImmediatePropagation()
        return
      }
      if (!isCheckpointMessage(event.data) || event.data.id !== config.id || event.data.target !== index) return
      setResult({ ready: event.data.finished, error: event.data.error })
      if (event.data.finished || event.data.error) onSettled(index)
    }
    window.addEventListener("message", receive, true)
    return () => window.removeEventListener("message", receive, true)
  }, [config.id, index, onSettled])
  return (
    <div
      ref={box}
      className="wf-image"
      data-workflow-step={index}
      data-ready={result.ready}
      data-error={result.error ?? undefined}
    >
      {active && (
        <iframe
          ref={frame}
          title={config.labels[index]}
          src={checkpointUrl(config, index, args, globals)}
          tabIndex={-1}
          style={{ width: pageWidth, height: pageHeight, transform: `translate(-50%, -50%) scale(${scale})` }}
        />
      )}
      {!result.ready && (
        <span role={result.error ? "alert" : "status"}>
          {result.error ? "页面加载失败：" + result.error : "正在准备页面…"}
        </span>
      )}
    </div>
  )
})

const seconds = 3
const clock = (t: number) => Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0")

function WorkflowDiagram({
  config,
  args,
  globals
}: {
  config: WorkflowConfig
  args: ProductPreviewProps
  globals: Record<string, unknown>
}) {
  const root = useRef<HTMLDivElement>(null)
  const parts = playback.snapshot().title.split("/")
  const title = parts.pop()?.replace(/^\d+\s+/, "")
  const [prepared, setPrepared] = useState(0)
  const settled = useCallback((i: number) => setPrepared((n) => Math.max(n, i + 1)), [])
  const [overview, setOverview] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [time, setTime] = useState(0)
  const [zoom, setZoom] = useState(false)
  const [full, setFull] = useState(false)
  const count = config.labels.length
  const duration = count * seconds
  const current = Math.min(count - 1, Math.floor(time / seconds))
  const seek = (t: number) => {
    setOverview(false)
    setZoom(false)
    setTime(Math.max(0, Math.min(duration, t)))
  }
  useEffect(() => {
    if (!playing || prepared <= current) return
    if (time >= duration) {
      setPlaying(false)
      return
    }
    const timer = window.setTimeout(
      () => setTime((t) => Math.min(duration, Math.round((t + 0.1 * speed) * 100) / 100)),
      100
    )
    return () => window.clearTimeout(timer)
  }, [prepared, current, playing, time, speed, duration])
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === root.current)
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [])
  const label = (i: number) => config.labels[i].replace(" · ", " ")
  const [action, ...details] = config.labels[current].split(" · ")
  return (
    <div ref={root} className="wf-player" data-workflow-diagram="" data-view={overview ? "overview" : "player"}>
      <header>
        <div>
          <small>{parts.slice(1).join(" / ")} / 操作流程</small>
          <h1>{title}</h1>
        </div>
        <button
          onClick={async () => {
            if (full) await document.exitFullscreen()
            else
              try {
                await root.current?.requestFullscreen()
              } catch {
                window.open(location.href, "_blank", "noopener")
              }
          }}
        >
          {full ? "退出全屏" : "全屏观看"}
        </button>
      </header>
      <section className="wf-panel">
        <div className="wf-heading">
          {overview ? (
            <>
              <strong>流程总览</strong>
              <span>
                {count} 个环节 · {duration} 秒
              </span>
            </>
          ) : (
            <>
              <span>
                {current + 1} / {count}
              </span>
              <strong>{label(current)}</strong>
              <button onClick={() => setZoom(!zoom)}>{zoom ? "适应窗口" : "放大"}</button>
              <a href={checkpointUrl(config, current, args, globals)} target="_blank" rel="noreferrer">
                打开单页 ↗
              </a>
            </>
          )}
        </div>
        <div className="wf-stage" data-workflow-viewport="" data-zoom={zoom}>
          {config.labels.map((text, i) => (
            <div className="wf-card" key={i} data-current={i === current}>
              <WorkflowStep
                config={config}
                index={i}
                args={args}
                globals={globals}
                active={i <= prepared}
                onSettled={settled}
              />
              {overview && (
                <button
                  onClick={() => {
                    seek(i * seconds)
                    setPlaying(false)
                  }}
                  aria-label={`环节 ${i + 1} · ${label(i)}`}
                >
                  <small>
                    环节 {i + 1} · {seconds} 秒
                  </small>
                  <strong>{text.replace(" · ", " ")}</strong>
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="wf-note">
          {overview ? (
            "点击环节可直接查看操作，也可以从头播放。"
          ) : (
            <>
              <b>{details.length ? action : "操作"}</b>
              {details.join(" · ") || action}
              <small>
                {seconds} 秒 · {current + 1} / {count}
              </small>
            </>
          )}
        </div>
      </section>
      <div role="toolbar" aria-label="流程播放控制" className="wf-bar">
        <button
          className="wf-primary"
          onClick={() => {
            if (overview || time >= duration) seek(0)
            setPlaying(!playing)
          }}
        >
          {overview ? "▶ 播放完整流程" : playing ? "Ⅱ 暂停" : time >= duration ? "↻ 重播" : "▶ 播放"}
        </button>
        <button
          disabled={overview}
          onClick={() => {
            setPlaying(false)
            setOverview(true)
            setTime(0)
            setZoom(false)
          }}
        >
          总览
        </button>
        <button
          aria-label="上一环节"
          disabled={overview || current === 0}
          onClick={() => seek((current - 1) * seconds)}
        >
          ←
        </button>
        <button
          aria-label="下一环节"
          disabled={!overview && current === count - 1}
          onClick={() => seek(overview ? 0 : (current + 1) * seconds)}
        >
          →
        </button>
        <label>
          速度{" "}
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {[0.5, 1, 1.5, 2, 3].map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </select>
        </label>
        <input
          type="range"
          aria-label="播放进度"
          min={0}
          max={duration}
          step={0.1}
          value={time}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <span>
          {clock(time)} / {clock(duration)}
        </span>
      </div>
    </div>
  )
}

function WorkflowCheckpoint({
  args,
  config,
  target,
  Preview
}: {
  args: ProductPreviewProps
  config: WorkflowConfig
  target: number
  Preview: ComponentType<ProductPreviewProps>
}) {
  const state = useSyncExternalStore(playback.subscribe, playback.snapshot)
  useEffect(() => {
    window.parent.postMessage(
      {
        type: "workflow-checkpoint",
        id: config.id,
        target,
        finished: state.finished,
        error: state.error
      } satisfies CheckpointMessage,
      new URL(document.referrer || window.location.href).origin
    )
  }, [config.id, target, state])
  return (
    <div
      id="workflow-page"
      className="h-dvh overflow-hidden bg-sidebar text-foreground"
      data-workflow-checkpoint={target}
      data-ready={state.finished}
    >
      <style>{`[data-workflow-paused] #workflow-page *, [data-workflow-paused] #workflow-page *::before, [data-workflow-paused] #workflow-page *::after { animation-play-state: paused !important; } #workflow-page > div { height: 100%; }`}</style>
      {state.error && <div role="alert">流程页面加载失败：{state.error}</div>}
      <Preview {...args} />
    </div>
  )
}

export function WorkflowPreview({
  args,
  config,
  globals,
  Preview = ProductPreview
}: {
  args: ProductPreviewProps
  config: WorkflowConfig
  globals: Record<string, unknown>
  Preview?: ComponentType<ProductPreviewProps>
}) {
  const target = workflowTarget(config)
  return target === null ? (
    <WorkflowDiagram key={JSON.stringify([config.id, args, globals])} config={config} args={args} globals={globals} />
  ) : (
    <WorkflowCheckpoint args={args} config={config} target={target} Preview={Preview} />
  )
}
