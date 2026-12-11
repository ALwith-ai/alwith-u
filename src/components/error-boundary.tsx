// Catches React render crashes and shows the error instead of a blank window.
import { error as logError } from "@tauri-apps/plugin-log"
import { Component, type ErrorInfo, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { errorDetails, errorMessage } from "@/lib/background-errors"
import i18n from "@/lib/i18n"

interface Props {
  children: ReactNode
  fallback?: ReactNode
  scope?: "chat" | "browser" | "fileEditor" | "workspacePreview"
  onRetry?: () => void
  onClose?: () => void
}

interface State {
  failure: { error: unknown } | null
  errorInfo: ErrorInfo | null
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failure: null, errorInfo: null }
  private readonly handleLanguageChanged = () => this.forceUpdate()

  override componentDidMount() {
    i18n.on("languageChanged", this.handleLanguageChanged)
  }

  override componentWillUnmount() {
    i18n.off("languageChanged", this.handleLanguageChanged)
  }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failure: { error } }
  }

  override componentDidCatch(error: unknown, errorInfo: ErrorInfo) {
    const scope = this.props.scope ? `/${this.props.scope}` : ""
    void logError(
      `[react${scope}] ${errorMessage(error)}\n${errorDetails(error)}\ncomponentStack:${errorInfo.componentStack ?? ""}`
    ).catch((failure) => console.error("[logError]", failure))
    this.setState({ errorInfo })
  }

  override render() {
    const { failure, errorInfo } = this.state
    if (failure === null) return this.props.children
    if (this.props.fallback) return this.props.fallback
    const { error } = failure
    const { scope, onRetry, onClose } = this.props
    const isDev = import.meta.env.DEV
    return (
      <div className="flex h-full min-h-0 min-w-0 items-center justify-center overflow-auto p-8">
        <div role="alert" className="flex max-w-xl min-w-0 flex-col gap-4">
          {(scope || !isDev) && (
            <p className="text-sm text-muted-foreground">{i18n.t(`errorBoundary.${scope ?? "title"}`)}</p>
          )}
          {isDev ? (
            <>
              <div className="flex items-center gap-2">
                <span className="rounded bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">
                  {i18n.t("errorBoundary.label")}
                </span>
                <span className="text-sm font-medium">{errorMessage(error)}</span>
              </div>
              {error instanceof Error && error.stack && (
                <pre className="max-h-[300px] overflow-auto rounded-lg border bg-muted/50 p-4 font-mono text-xs break-all whitespace-pre-wrap">
                  {error.stack}
                </pre>
              )}
              {errorInfo?.componentStack && (
                <details>
                  <summary className="cursor-pointer text-xs text-muted-foreground">
                    {i18n.t("errorBoundary.componentStack")}
                  </summary>
                  <pre className="mt-2 max-h-[200px] overflow-auto rounded-lg border bg-muted/50 p-4 font-mono text-xs break-all whitespace-pre-wrap">
                    {errorInfo.componentStack}
                  </pre>
                </details>
              )}
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onRetry?.()
                this.setState({ failure: null, errorInfo: null })
              }}
            >
              {i18n.t("errorBoundary.retry")}
            </Button>
            {onClose && (
              <Button variant="ghost" size="sm" onClick={onClose}>
                {i18n.t("errorBoundary.close")}
              </Button>
            )}
          </div>
        </div>
      </div>
    )
  }
}
