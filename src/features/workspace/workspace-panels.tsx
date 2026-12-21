import { resolveSplitWidths as resolvePanelWidths } from "@nyssance/atlas/layout"
import { useAtlas } from "@nyssance/atlas/react"
import "@nyssance/atlas/styles.css"
import { DesktopCanvasContext as CanvasContext } from "@alwith/module-desktop-shell/react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import {
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react"
import { createPortal, flushSync } from "react-dom"
import { useTranslation } from "react-i18next"

import { ErrorBoundary } from "@/components/error-boundary"
import { Button } from "@/components/ui/button"

import { type PanelControls, PanelControlsContext } from "./panel-controls-context"
import { PanelDivider } from "./panel-divider"
import { PreviewPaneContext } from "./preview-pane-context"
import "./workspace.css"

// Desktop's two main Atlas regions, in chat/preview order. Both remain mounted.
export function WorkspacePanels({
  chat,
  preview,
  previewKey,
  onPreviewClose,
  visible,
  maximized,
  onMaximizedChange,
  controlsRef
}: {
  controlsRef?: Ref<PanelControls>
  chat: ReactNode
  preview: ReactNode
  previewKey?: string
  onPreviewClose?: () => void
  visible: boolean
  maximized: boolean
  onMaximizedChange: (maximized: boolean) => void
}): ReactNode {
  const { t, i18n } = useTranslation()
  const canvas = useContext(CanvasContext)
  const previewPane = useContext(PreviewPaneContext)
  const unified = canvas !== null && previewPane !== null
  const root = useRef<HTMLDivElement | null>(null)
  const dragging = useRef(false)
  const dragStart = useRef(0)
  const previousVisible = useRef(visible)
  const previousMaximized = useRef(maximized)
  const [draggingPreview, setDraggingPreview] = useState(false)
  const [viewportWidth, setViewportWidth] = useState(0)
  const [previewWidth, setPreviewWidth] = useState(0)
  const [manuallySeparated, setManuallySeparated] = useState(false)
  const [edges, setEdges] = useState({ previous: false, next: false })
  const [edgeZone, setEdgeZone] = useState<"start" | "end" | null>(null)
  const { ref: atlasRef, atlas } = useAtlas({
    direction: i18n.dir(),
    initialRegion: "chat",
    watchResize: false,
    manageInert: false,
    hoverNavigation: false,
    blocked: () => dragging.current
  })
  const budget = canvas?.budget ?? viewportWidth
  const fullViewportWidth = canvas?.viewportWidth ?? viewportWidth
  const widths = resolvePanelWidths(budget, visible, previewWidth, fullViewportWidth, manuallySeparated)
  const chatWidth = maximized ? 0 : widths.chat
  const fileWidth = maximized ? budget : widths.preview
  const restoreSplit = unified ? canvas.restoreSplit?.get("preview") : undefined
  const expanded =
    maximized || !!restoreSplit || (!unified && visible && budget > 0 && widths.chat + widths.preview > budget)
  const navigate = canvas?.navigate
  const controls = useMemo<PanelControls>(
    () => ({
      expanded,
      toggleExpanded() {
        if (expanded) {
          restoreSplit?.()
          setPreviewWidth(0)
          setManuallySeparated(false)
          onMaximizedChange(false)
          navigate?.("chat")
        } else {
          onMaximizedChange(true)
        }
      }
    }),
    [expanded, restoreSplit, onMaximizedChange, navigate]
  )
  useImperativeHandle(controlsRef, () => controls, [controls])
  const showPreviewPane = previewPane?.show
  useLayoutEffect(() => {
    showPreviewPane?.({ hidden: !visible, maximized: visible && maximized })
  }, [showPreviewPane, visible, maximized])
  useEffect(() => {
    if (!navigate) return
    if (visible && (!previousVisible.current || (maximized && !previousMaximized.current))) navigate("preview")
    previousVisible.current = visible
    previousMaximized.current = maximized
  }, [navigate, visible, maximized])

  useLayoutEffect(() => {
    const node = root.current
    if (!node || unified) return
    const measure = (): void => setViewportWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(() => flushSync(measure))
    observer.observe(node)
    return () => observer.disconnect()
  }, [unified])

  useEffect(() => {
    if (!visible || maximized) {
      setPreviewWidth(0)
      setManuallySeparated(false)
    }
  }, [visible, maximized])

  useEffect(() => {
    if (!atlas || unified) return
    const update = (): void => {
      const geometry = atlas.getGeometry()
      setEdges({ previous: geometry.selected > 0, next: geometry.selected < geometry.snaps.length - 1 })
    }
    atlas.on("select", update).on("reInit", update)
    update()
    return () => {
      atlas.off("select", update).off("reInit", update)
    }
  }, [atlas, unified])

  useLayoutEffect(() => {
    if (!atlas || unified || dragging.current) return
    const selected = atlas.getGeometry().groups[atlas.getGeometry().selected]
    const region = !visible
      ? 0
      : !previousVisible.current || maximized || previousMaximized.current
        ? 1
        : (selected?.[0] ?? 0)
    previousVisible.current = visible
    previousMaximized.current = maximized
    atlas.refresh()
    const snap = atlas.getGeometry().groups.findIndex((group) => group.includes(region))
    if (snap !== -1) atlas.goToSnap(snap, { instant: true })
  }, [atlas, unified, chatWidth, fileWidth, visible, maximized, draggingPreview])

  const panel = (
    <aside id="file-workspace-panel" className="file-workspace-panel" aria-label={t("workspace.files")}>
      <ErrorBoundary key={previewKey} scope="workspacePreview" onClose={onPreviewClose}>
        {preview}
      </ErrorBoundary>
    </aside>
  )
  // In the main window the shell's Atlas canvas owns the preview pane, its divider and every gutter.
  if (unified)
    return (
      <PanelControlsContext.Provider value={controls}>
        <div className="file-workspace-chat">{chat}</div>
        {previewPane.slot && createPortal(panel, previewPane.slot)}
      </PanelControlsContext.Provider>
    )

  return (
    <PanelControlsContext.Provider value={controls}>
      <div
        ref={root}
        className="file-workspace-layout"
        data-unified-canvas={canvas !== null}
        data-split={!maximized && visible && widths.chat + widths.preview > budget}
        data-open={visible}
        data-view-mode={maximized}
        data-edge={edgeZone}
        onMouseMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect()
          const x = i18n.dir() === "rtl" ? bounds.right - event.clientX : event.clientX - bounds.left
          setEdgeZone(x < 56 ? "start" : x > bounds.width - 56 ? "end" : null)
        }}
        onMouseLeave={() => setEdgeZone(null)}
      >
        <div ref={unified ? undefined : atlasRef} className="file-workspace-viewport" data-atlas-layout="sized">
          <div className="file-workspace-track" data-atlas-track>
            <div
              className="file-workspace-slide"
              data-atlas-region="chat"
              data-atlas-collapsed={chatWidth === 0 && (visible || maximized || unified)}
              style={{ width: !visible && !maximized && !canvas ? "100%" : chatWidth }}
              inert={maximized}
              aria-hidden={maximized}
            >
              <div className="file-workspace-slab" data-atlas-pane>
                <div className="file-workspace-chat">{chat}</div>
              </div>
            </div>
            <div
              data-atlas-region="preview"
              data-atlas-collapsed={fileWidth === 0}
              className="file-workspace-slide file-workspace-preview-slide"
              style={{ width: fileWidth }}
            >
              <div className="file-workspace-slab" data-atlas-pane inert={!visible} aria-hidden={!visible}>
                {panel}
              </div>
              {(draggingPreview || (visible && !maximized)) && (
                <PanelDivider
                  label={t("workspace.resize")}
                  width={fileWidth}
                  direction={i18n.dir()}
                  onStart={() => {
                    if (maximized) onMaximizedChange(false)
                    // Keep the requested width when splitting substitutes a full-screen display width.
                    dragStart.current = previewWidth || fileWidth
                    dragging.current = true
                    setDraggingPreview(true)
                  }}
                  onDrag={(dx) => {
                    // Zero means automatic sizing; retain a positive request across the split threshold.
                    const requested = Math.max(1, Math.round(dragStart.current + dx))
                    // Growing preview collapses chat at its minimum; shrinking preview still moves it to the next screen.
                    const hideChat = dx > 0 && budget - requested <= 320
                    onMaximizedChange(hideChat)
                    const next = resolvePanelWidths(budget, true, requested, fullViewportWidth)
                    setPreviewWidth(requested)
                    // A manual split survives navigation and window resizing until another divider adjustment.
                    setManuallySeparated(next.chat + next.preview > budget)
                  }}
                  onEnd={() => {
                    dragging.current = false
                    setDraggingPreview(false)
                  }}
                />
              )}
            </div>
          </div>
        </div>
        {edges.previous && (
          <Button
            className="workspace-page-arrow workspace-page-previous"
            variant="outline"
            size="icon-sm"
            aria-label={t("workspace.previousPane")}
            onClick={() => atlas?.goToSnap(atlas.getGeometry().selected - 1)}
          >
            <ChevronLeft />
          </Button>
        )}
        {edges.next && (
          <Button
            className="workspace-page-arrow workspace-page-next"
            variant="outline"
            size="icon-sm"
            aria-label={t("workspace.nextPane")}
            onClick={() => atlas?.goToSnap(atlas.getGeometry().selected + 1)}
          >
            <ChevronRight />
          </Button>
        )}
      </div>
    </PanelControlsContext.Provider>
  )
}
