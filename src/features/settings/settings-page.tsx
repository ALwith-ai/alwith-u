// The settings window (ALwith Desktop's SettingsPage): section list in the sidebar, one
// section on the right. The initial section comes from `?tab=`, later switches from the
// `settings-change-tab` event; closing the window hides it so reopening is instant.

import { MENU_HIGHLIGHT, NavigationItemButton, NavigationStack } from "@alwith/module-chat/session-list"
import { AuxWindowShell } from "@alwith/module-desktop-shell/settings"
import { listen } from "@tauri-apps/api/event"
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow"
import {
  BlocksIcon,
  CloudIcon,
  Code2Icon,
  ContrastIcon,
  CpuIcon,
  FolderTreeIcon,
  ImageIcon,
  InfoIcon,
  MicIcon,
  MonitorIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  TouchpadIcon,
  UserIcon
} from "lucide-react"
import { lazy, startTransition, Suspense, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Pane } from "@/components/alwith-ui/pane"
import { useDriveVisible } from "@/features/drive/use-drive-visible"
import { logBackgroundError } from "@/lib/background-errors"
import { SETTINGS_CHANGE_TAB, SETTINGS_SECTIONS, type SettingsSection } from "@/lib/window-manager"

import { ExplorerSection } from "./sections/explorer-section"
import { GeneralSection } from "./sections/general-section"
import { TrackpadRow } from "./sections/trackpad-row"
import "./settings.css"

// Discover extension pages independently so loading their host never blocks built-in settings.
const SettingsExtensionNavigation = lazy(() =>
  import("./settings-extensions").then((m) => ({ default: m.SettingsExtensionNavigation }))
)
const SettingsExtensionPanel = lazy(() =>
  import("./settings-extensions").then((m) => ({ default: m.SettingsExtensionPanel }))
)
// Only the selected section mounts. Fetch the other modules after the first render.
const sections = {
  AboutSection: () => import("./sections/about-section").then((m) => ({ default: m.AboutSection })),
  DriveSettings: () => import("@/features/drive/drive").then((m) => ({ default: m.DriveSettings })),
  ExtensionsSection: () =>
    import("@/features/extensions/extensions-section").then((m) => ({ default: m.ExtensionsSection })),
  MobileSection: () => import("@/features/mobile/mobile-section").then((m) => ({ default: m.MobileSection })),
  EditorSettingsSection: () =>
    import("@/features/workspace/editor-settings-dialog").then((m) => ({ default: m.EditorSettingsSection })),
  AccountSection: () => import("./sections/account-section").then((m) => ({ default: m.AccountSection })),
  AppearanceSection: () => import("./sections/appearance-section").then((m) => ({ default: m.AppearanceSection })),
  ComputerSection: () => import("./sections/computer-section").then((m) => ({ default: m.ComputerSection })),
  ImageSection: () => import("./sections/image-section").then((m) => ({ default: m.ImageSection })),
  ProviderSection: () => import("./sections/provider-section").then((m) => ({ default: m.ProviderSection })),
  VoiceSection: () => import("./sections/voice-section").then((m) => ({ default: m.VoiceSection }))
}
const AboutSection = lazy(sections.AboutSection)
const DriveSettings = lazy(sections.DriveSettings)
const ExtensionsSection = lazy(sections.ExtensionsSection)
const MobileSection = lazy(sections.MobileSection)
const EditorSettingsSection = lazy(sections.EditorSettingsSection)
const AccountSection = lazy(sections.AccountSection)
const AppearanceSection = lazy(sections.AppearanceSection)
const ComputerSection = lazy(sections.ComputerSection)
const ImageSection = lazy(sections.ImageSection)
const ProviderSection = lazy(sections.ProviderSection)
const VoiceSection = lazy(sections.VoiceSection)

function prepareSections() {
  for (const load of Object.values(sections)) {
    void load().catch((error: unknown) => logBackgroundError("settings/preload", error))
  }
}

const ICONS: Record<SettingsSection, typeof InfoIcon> = {
  mobile: SmartphoneIcon,
  account: UserIcon,
  computer: MonitorIcon,
  drive: CloudIcon,
  general: SlidersHorizontalIcon,
  trackpad: TouchpadIcon,
  editor: Code2Icon,
  explorer: FolderTreeIcon,
  appearance: ContrastIcon,
  provider: CpuIcon,
  images: ImageIcon,
  voice: MicIcon,
  extensions: BlocksIcon,
  about: InfoIcon
}

function isSection(value: string | null): value is SettingsSection {
  return value !== null && (SETTINGS_SECTIONS as string[]).includes(value)
}

export function SettingsPage() {
  const driveVisible = useDriveVisible()
  const [extensionSection, setExtensionSection] = useState<string | null>(null)
  const { t } = useTranslation()
  const [section, setSection] = useState<SettingsSection>(() => {
    const tab = new URLSearchParams(window.location.search).get("tab")
    return isSection(tab) ? tab : "general"
  })

  // Keep the current panel and its selection together until the next module can render.
  function selectSection(id: SettingsSection) {
    startTransition(() => {
      setSection(id)
      setExtensionSection(null)
    })
  }

  useEffect(() => {
    const frame = requestAnimationFrame(prepareSections)
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    const stop = listen<string>(SETTINGS_CHANGE_TAB, (event) => {
      if (isSection(event.payload)) selectSection(event.payload)
    })
    return () => void stop.then((fn) => fn())
  }, [])

  // Close = hide: the window keeps its state and the next open is instant (VS Code and
  // Obsidian do the same).
  useEffect(() => {
    const win = getCurrentWebviewWindow()
    const stop = win.onCloseRequested((event) => {
      event.preventDefault()
      void win.hide().catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
    })
    return () =>
      void stop
        .then((fn) => fn())
        .catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
  }, [])

  function renderSection() {
    switch (section) {
      case "drive":
        return driveVisible ? <DriveSettings /> : <AccountSection onOpenMobile={() => selectSection("mobile")} />
      case "account":
        return <AccountSection onOpenMobile={() => selectSection("mobile")} />
      case "editor":
        return <EditorSettingsSection />
      case "explorer":
        return <ExplorerSection />
      case "mobile":
        return <MobileSection onOpenAccount={() => selectSection("account")} />
      case "computer":
        return <ComputerSection />
      case "trackpad":
        return <TrackpadRow />
      case "general":
        return <GeneralSection />
      case "appearance":
        return <AppearanceSection />
      case "voice":
        return <VoiceSection />
      case "provider":
        return <ProviderSection />
      case "images":
        return <ImageSection onOpenModels={() => selectSection("provider")} />
      case "about":
        return <AboutSection />
      case "extensions":
        return <ExtensionsSection settings />
    }
  }

  const sidebar = (
    <>
      <NavigationStack
        role="navigation"
        aria-label={t("settings.title")}
        className="min-h-0 overflow-y-auto px-3 pt-5 pb-4 [&>*]:shrink-0"
      >
        {SETTINGS_SECTIONS.filter((id) => id !== "drive" || driveVisible).map((id) => {
          const Icon = ICONS[id]
          return (
            <NavigationItemButton
              key={id}
              className={MENU_HIGHLIGHT}
              active={extensionSection === null && id === section}
              aria-current={extensionSection === null && id === section ? "page" : undefined}
              onClick={() => selectSection(id)}
            >
              <Icon />
              <span>{t(`settings.${id}`)}</span>
            </NavigationItemButton>
          )
        })}
        <Suspense fallback={null}>
          <SettingsExtensionNavigation
            activeId={extensionSection}
            onSelect={(id) => startTransition(() => setExtensionSection(id))}
          />
        </Suspense>
      </NavigationStack>
    </>
  )

  return (
    <AuxWindowShell
      sidebar={sidebar}
      sidebarClassName="w-60 [--navigation-row-height:30px]"
      className="settings-window"
    >
      <Pane className="pe-0" viewportClassName="px-6 pt-5 pb-10">
        <Suspense fallback={null}>
          {extensionSection === null ? (
            <section className="settings-content mx-auto w-full max-w-3xl" aria-label={t(`settings.${section}`)}>
              {renderSection()}
            </section>
          ) : (
            <SettingsExtensionPanel id={extensionSection} />
          )}
        </Suspense>
      </Pane>
    </AuxWindowShell>
  )
}
