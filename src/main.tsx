import { DriveNotificationProvider } from "@alwith/module-drive/react"
import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { attachConsole, info } from "@tauri-apps/plugin-log"
import { platform } from "@tauri-apps/plugin-os"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { toast } from "sonner"

import { App } from "@/app"
import { AppDirectionProvider } from "@/components/alwith-ui/app-direction-provider"
import { WindowsMainWindowShell } from "@/components/alwith-ui/windows-main-window-shell"
import { ErrorBoundary } from "@/components/error-boundary"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { hydrateChatFont } from "@/features/appearance/chat-font"
import { DesktopZoomFeedback } from "@/features/appearance/desktop-zoom-feedback"
import { AuthGate } from "@/features/auth/auth-gate"
import { initPlatformAuth } from "@/features/auth/store"
import { hydrateNavigationSound } from "@/features/chat/codex/navigation-sound-store"
import { predictionPreference } from "@/features/chat/composer/prediction-preference"
import { restoreComputer } from "@/features/computer/operations"
import { reportExtensionError } from "@/features/extensions/runtime"
import { startStartupImports } from "@/features/extensions/startup-import-control"
import { initializeMobile } from "@/features/mobile/bridge"
import { initializeVibemonMain } from "@/features/vibemon/main-host"
import { listenForEditHistory } from "@/features/workspace/editor-shortcuts"
import { reportBackgroundError } from "@/lib/background-errors"
import { initializeZoom } from "@/lib/desktop-zoom"
import { installGlobalErrorHandlers } from "@/lib/global-errors"
import { initI18n } from "@/lib/i18n"
import { installNativeFileDropGuard } from "@/lib/native-file-drop"
import { startPreferenceSync } from "@/lib/preference-sync"
import { loadPreferences } from "@/lib/preferences"
import { bootstrapSettings } from "@/lib/settings-store"
import { showStartupFailure, startupStep } from "@/lib/startup-step"
import "./index.css"

if (isTauri()) installNativeFileDropGuard(window)

const driveNotices = {
  error(message: string): void {
    toast.error(message, { id: "drive-background-error" })
  },
  success(message: string): void {
    toast.success(message, { id: "drive-task-completed" })
  }
}

installGlobalErrorHandlers(window, "main/unhandled")

async function bootstrap(): Promise<void> {
  if (isTauri() && platform() === "windows") {
    document.documentElement.dataset.windowBackdrop = "acrylic"
  }
  await startupStep("settings", bootstrapSettings)
  await startupStep("mobile", initializeMobile).catch((error: unknown) =>
    reportBackgroundError("startup/mobile", error)
  )
  await startupStep("console", attachConsole)
  await info("frontend booting")
  const preferences = await startupStep("preferences", loadPreferences)
  predictionPreference.setState({ enabled: preferences.composerPredictions ?? true })
  await startupStep("language", () => initI18n(preferences.language))
  if (isTauri()) {
    await startupStep("edit history", listenForEditHistory)
    await startupStep("power listener", () =>
      listen<string>("power:error", ({ payload }) => reportBackgroundError("power", payload))
    )
    void startupStep("computer", restoreComputer).catch((error: unknown) =>
      reportBackgroundError("startup/computer", error)
    )
    void startStartupImports().catch(reportExtensionError)
  }
  await startupStep("zoom", initializeZoom)
  hydrateNavigationSound({ soundMode: preferences.navigationSoundMode, instrument: preferences.navigationInstrument })
  hydrateChatFont({ fontFamily: preferences.chatFontFamily, fontSize: preferences.chatFontSize })
  void startPreferenceSync()
  await startupStep("auth listeners", initPlatformAuth)
  await startupStep("vibemon host", initializeVibemonMain)
  const root = document.getElementById("root")
  if (!root) throw new Error("index.html has no #root")
  createRoot(root).render(
    <StrictMode>
      <AppDirectionProvider>
        <ThemeProvider>
          <TooltipProvider>
            <ErrorBoundary>
              <DriveNotificationProvider notify={driveNotices}>
                <WindowsMainWindowShell>
                  <AuthGate>
                    <App initialPreferences={preferences} />
                    <DesktopZoomFeedback />
                  </AuthGate>
                </WindowsMainWindowShell>
              </DriveNotificationProvider>
            </ErrorBoundary>
            <Toaster position="bottom-right" />
          </TooltipProvider>
        </ThemeProvider>
      </AppDirectionProvider>
    </StrictMode>
  )
  void info("[startup] root render requested").catch(console.error)
}

bootstrap().catch((failure: unknown) => {
  showStartupFailure(failure)
  reportBackgroundError("bootstrap", failure)
})
