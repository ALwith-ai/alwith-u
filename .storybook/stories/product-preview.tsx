import { VibemonQuickReply, VibemonWindow } from "@alwith/module-auth/vibemon/react"
import { isFormElicitation } from "@alwith/module-chat/client"
import type { SessionSummary } from "@alwith/module-chat/client"
import { type ComposerDraft, exportDraft, importDraft } from "@alwith/module-chat/conversation"
import type { FormAction } from "@alwith/module-chat/conversation"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { toast, Toaster } from "sonner"

import { SidebarInset } from "@/components/ui/sidebar"

import { Pane } from "../../src/components/alwith-ui/pane"
import { toolboxContentClassName } from "../../src/components/alwith-ui/toolbox-layout"
import { WindowsMainWindowShell } from "../../src/components/alwith-ui/windows-main-window-shell"
import { DesktopZoomFeedback } from "../../src/features/appearance/desktop-zoom-feedback"
import { WallpaperBackground } from "../../src/features/appearance/wallpaper/background"
import { AuthGate } from "../../src/features/auth/auth-gate"
import { ChatWindow } from "../../src/features/chat-window/chat-window"
import { ActionCard, ElicitationFormDialog } from "../../src/features/chat/action-card"
import { ChatView } from "../../src/features/chat/chat-view"
import { ConnectionNotice } from "../../src/features/chat/connection-notice"
import { DRAFT_SESSION_ID, DraftChat } from "../../src/features/chat/draft-chat"
import { ChatProjectMenu } from "../../src/features/chat/project-session-popover"
import { DriveDeleteConfirmation, DrivePage, DriveStatus } from "../../src/features/drive/drive"
import { ExtensionNavigation } from "../../src/features/extensions/extension-navigation"
import { ExtensionStatusBar } from "../../src/features/extensions/extension-outlets"
import { ExtensionMount, ExtensionPage } from "../../src/features/extensions/extension-view"
import { ExtensionsSection } from "../../src/features/extensions/extensions-section"
import { GamepadWindow } from "../../src/features/gamepad/gamepad-window"
import { GuidePage } from "../../src/features/guide/guide-page"
import { AppStatusBar } from "../../src/features/layout/components/app-status-bar"
import { LeadingNavigation } from "../../src/features/layout/components/leading-navigation"
import { MainSidebarLayout } from "../../src/features/layout/components/main-sidebar-layout"
import { CommandPalette } from "../../src/features/palette/command-palette"
import { pluginCreatorDraft } from "../../src/features/plugins/plugin-creator"
import { PluginDetailPage } from "../../src/features/plugins/plugin-detail-page"
import { PluginIconDefinitions } from "../../src/features/plugins/plugin-icon"
import { PluginsPage } from "../../src/features/plugins/plugins-page"
import { skillCreatorDraft } from "../../src/features/plugins/skill-creator"
import { ArchivedChatsPage } from "../../src/features/sessions/archived-chats-page"
import { SessionSidebar } from "../../src/features/sessions/session-sidebar"
import { HotkeysDialog } from "../../src/features/settings/hotkeys-dialog"
import { SettingsPage } from "../../src/features/settings/settings-page"
import { VibemonCenter } from "../../src/features/vibemon/vibemon-center"
import { useWorkspace, WorkspaceHeaderContext } from "../../src/features/workspace/context"
import { FileWorkspace } from "../../src/features/workspace/file-workspace"
import i18n from "../../src/lib/i18n"
import { useProviders } from "../../src/lib/use-providers"
import { PROJECT_DIRECTORY } from "../fixtures/catalog"
import { type ChatTransfer, openChatWindow, previewPreferences, resetChatWindow } from "../fixtures/chat-window"
import { client, useApp, useSession } from "../fixtures/client"
import { useExtensions } from "../fixtures/extensions"
import { resetMainDraft } from "../fixtures/new-chat"
import { pluginEntry } from "../fixtures/plugins"
import type { PreviewState } from "../fixtures/prepare"

export interface ProductPreviewProps extends PreviewState {
  page?:
    | "chat"
    | "plugins"
    | "pluginDetail"
    | "archives"
    | "extensions"
    | "extension"
    | "settings"
    | "guide"
    | "gamepad"
    | "vibemon"
    | "login"
    | "floating"
    | "vibemonWindow"
    | "vibemonBubble"
  settingsSection?: string
  paletteOpen?: boolean
  hotkeysOpen?: boolean
  height?: number
  width?: number
}

function OpenFixtureFile({ file }: { file?: string | null }) {
  const openFile = useWorkspace()?.openFile
  useEffect(() => {
    if (file && openFile)
      void openFile(`${PROJECT_DIRECTORY}/${file}`, PROJECT_DIRECTORY).catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
  }, [file, openFile])
  return null
}

export function ProductPreview({
  page: initialPage = "chat",
  chatCase = "welcome",
  initialDirectory,
  settingsSection = "general",
  extensionId = "unavailable",
  sidebarPinned = true,
  paletteOpen: initialPalette = false,
  hotkeysOpen: initialHotkeys = false,
  file,
  width,
  height
}: ProductPreviewProps) {
  const { host: extensions, state: extensionState } = useExtensions()
  const reportError = (error: unknown) => toast.error(error instanceof Error ? error.message : String(error))
  const openExtension = (id: string) => {
    setSurfaceId(id)
    setPage("extension")
  }
  const actions = useApp((state) => state.actions)
  const globalActions = actions.filter((action) => action.sessionId === null)
  const globalForms = globalActions.filter(
    (action): action is FormAction => action.kind === "elicitation" && isFormElicitation(action.params)
  )
  const actionCards = globalActions
    .filter((action) => !globalForms.some((form) => form.id === action.id))
    .map((action) => <ActionCard key={action.id} action={action} />)
  const [page, setPage] = useState(initialPage)
  const [surfaceId, setSurfaceId] = useState(extensionId)
  const [paletteOpen, setPaletteOpen] = useState(initialPalette)
  const [hotkeysOpen, setHotkeysOpen] = useState(initialHotkeys)
  const [selectedId, setSelectedId] = useState<string | null>(
    chatCase === "welcome" || chatCase === "project" ? null : chatCase
  )
  const [cwd, setCwd] = useState<string | null>(
    initialDirectory === undefined ? (chatCase === "welcome" ? null : PROJECT_DIRECTORY) : initialDirectory
  )
  const [generation, setGeneration] = useState(0)
  const providerSnapshot = useProviders()
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const [driveTarget, setDriveTarget] = useState<HTMLDivElement | null>(null)
  const session = useSession(selectedId)
  const drafts = useApp((state) => state.draftSessions)
  const connection = useApp((state) => state.connection)
  const error = useApp((state) => state.connectionError)
  const leading = ["plugins", "pluginDetail", "extensions", "archives", "extension", "vibemon"].includes(page)
  const leadingPage =
    page === "archives"
      ? "archives"
      : page === "vibemon"
        ? "vibemon"
        : page === "extensions" || page === "extension"
          ? "extensions"
          : "plugins"
  useEffect(() => {
    const navigate = (event: Event) => {
      const detail = (event as CustomEvent<{ page: ProductPreviewProps["page"]; section?: string }>).detail
      if (detail.section) {
        const url = new URL(window.location.href)
        url.searchParams.set("tab", detail.section)
        history.replaceState(null, "", url)
      }
      setPage(detail.page ?? "chat")
    }
    const transfer = (event: Event) => {
      const value = (event as CustomEvent<ChatTransfer>).detail
      setSelectedId(value.sessionId)
      setCwd(value.cwd)
    }
    window.addEventListener("storybook:navigate", navigate)
    window.addEventListener("storybook:transfer", transfer)
    return () => {
      window.removeEventListener("storybook:navigate", navigate)
      window.removeEventListener("storybook:transfer", transfer)
    }
  }, [])
  useEffect(() => {
    if (initialPage !== "settings") return
    const url = new URL(window.location.href)
    url.searchParams.set("tab", settingsSection)
    history.replaceState(null, "", url)
  }, [initialPage, settingsSection])
  const select = (thread: SessionSummary) => {
    void (async () => {
      if (thread.archived) await client.unarchive(thread.sessionId)
      await client.open(thread.sessionId, thread.cwd)
      setCwd(thread.cwd)
      setSelectedId(thread.sessionId)
      setPage("chat")
    })()
  }
  const newChat = (directory?: string | null, input?: ComposerDraft) => {
    void resetMainDraft(directory === undefined ? (session?.cwd ?? cwd) : directory)
      .then((target) => {
        if (input) importDraft(DRAFT_SESSION_ID, input)
        setCwd(target)
        setSelectedId(null)
        setGeneration((value) => value + 1)
        setPage("chat")
      })
      .catch(reportError)
  }
  const projectMenu = (
    <ChatProjectMenu
      cwd={session?.cwd ?? cwd}
      currentSessionId={selectedId}
      onSelect={select}
      onNewChat={() => newChat()}
    />
  )
  const moveToWindow = () => {
    void exportDraft(selectedId ?? DRAFT_SESSION_ID)
      .then((draft) => {
        resetChatWindow(selectedId, session?.cwd ?? cwd, draft)
        setPage("floating")
      })
      .catch((error: unknown) => toast.error(String(error)))
  }
  const chat =
    session !== null && !drafts[session.id] ? (
      <ChatView
        key={session.id}
        session={session}
        projectMenu={projectMenu}
        onSelectSession={select}
        onOpenWindow={moveToWindow}
        onReturnToMain={page === "floating" ? () => setPage("chat") : undefined}
        onNewChat={() => newChat()}
        onDeleted={() => newChat()}
      />
    ) : (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ConnectionNotice
          connection={connection}
          error={error}
          onReconnect={async () => {
            await client.connect().catch(reportError)
          }}
        />
        <DraftChat
          key={generation}
          owner="main"
          cwd={cwd}
          providerSnapshot={providerSnapshot}
          projectMenu={projectMenu}
          onCreated={setSelectedId}
          onCwdChange={setCwd}
          onSendingChange={() => {}}
          onNewChat={() => newChat()}
          onOpenWindow={moveToWindow}
        />
      </div>
    )
  const fullPage =
    page === "vibemonWindow" ? (
      <VibemonWindow />
    ) : page === "vibemonBubble" ? (
      <VibemonQuickReply />
    ) : page === "settings" ? (
      <SettingsPage key={settingsSection} />
    ) : page === "guide" ? (
      <GuidePage />
    ) : page === "gamepad" ? (
      <GamepadWindow />
    ) : page === "login" ? (
      <AuthGate>
        <ProductPreview page="chat" />
      </AuthGate>
    ) : page === "floating" ? (
      <div className="flex h-full w-full items-center justify-center p-4">
        <div className="h-[640px] max-h-full w-[560px] max-w-full [&>main]:!h-full">
          <ChatWindow preferences={previewPreferences} />
        </div>
      </div>
    ) : null
  return (
    <div
      className={`h-dvh overflow-hidden ${page === "vibemonWindow" || page === "vibemonBubble" ? "bg-transparent" : "bg-sidebar"}`}
      style={{ ...(width ? { width, maxWidth: "100vw" } : {}), ...(height ? { height } : {}) }}
    >
      {fullPage ?? (
        <WindowsMainWindowShell>
          <WallpaperBackground onError={reportError}>
            <MainSidebarLayout
              initialPinned={sidebarPinned}
              screen={leading ? "leading" : "main"}
              onScreenChange={(screen) => setPage(screen === "main" ? "chat" : "extensions")}
              toolbar={
                <div hidden={leading} className="main-workspace-toolbar flex items-center gap-2">
                  <div ref={setToolbar} />
                </div>
              }
              statusBar={
                <AppStatusBar
                  start={
                    <ExtensionStatusBar
                      views={extensions.views}
                      renderView={(view) => <ExtensionMount id={view.id} />}
                    />
                  }
                  end={<DriveStatus />}
                />
              }
              sidebar={
                <SessionSidebar
                  screen={leading ? "leading" : "main"}
                  leadingPage={leadingPage}
                  selectedId={selectedId}
                  onSelect={select}
                  onNewChat={() => newChat()}
                  onNewProjectChat={(directory) => newChat(directory)}
                  onSearch={() => setPaletteOpen(true)}
                  onOpenWindow={() => void openChatWindow()}
                  onOpenSettings={() => setPage("settings")}
                  onOpenVibemon={() => setPage("vibemon")}
                  onOpenPlugins={() => setPage("extensions")}
                  extensionNavigation={
                    <ExtensionNavigation
                      host={extensions}
                      manifests={extensionState.native?.installations.map((item) => item.manifest) ?? []}
                      activeView={surfaceId}
                      onOpenSurface={openExtension}
                      onError={reportError}
                    />
                  }
                  drivePanel={<div ref={setDriveTarget} className="min-h-0 flex-1 overflow-auto" />}
                  onSwitchScreen={() => setPage(leading ? "chat" : "extensions")}
                />
              }
              leading={
                <>
                  <LeadingNavigation
                    activePage={leadingPage}
                    onOpenVibemon={() => setPage("vibemon")}
                    onOpenPlugins={() => setPage("extensions")}
                    onOpenArchives={() => setPage("archives")}
                  >
                    <ExtensionNavigation
                      host={extensions}
                      manifests={extensionState.native?.installations.map((item) => item.manifest) ?? []}
                      activeView={surfaceId}
                      onOpenSurface={openExtension}
                      onError={reportError}
                    />
                  </LeadingNavigation>
                  <SidebarInset className="main-chat-surface flex min-h-0 flex-col">
                    {leading && actionCards.length > 0 && (
                      <div className="mx-auto w-full max-w-3xl px-6 pt-12">{actionCards}</div>
                    )}
                    {(page === "plugins" || page === "extensions") && (
                      <PluginsPage
                        cwd={cwd}
                        active
                        onOpenCatalog={() => setPage("plugins")}
                        onCreatePlugin={() =>
                          newChat(undefined, pluginCreatorDraft(i18n.t("plugins.createPrompt"), null))
                        }
                        onCreateSkill={() => newChat(undefined, skillCreatorDraft(i18n.t))}
                        extensions={{
                          active: page === "extensions",
                          onOpen: () => setPage("extensions"),
                          content: (
                            <Pane className="pe-0" viewportClassName="pe-0">
                              <div className={`${toolboxContentClassName} pt-8`}>
                                <ExtensionsSection onOpenSurface={openExtension} />
                              </div>
                            </Pane>
                          )
                        }}
                      />
                    )}
                    {page === "pluginDetail" && (
                      <>
                        <PluginIconDefinitions />
                        <PluginDetailPage entry={pluginEntry(2)} onCatalog={() => setPage("plugins")} />
                      </>
                    )}
                    {page === "archives" && <ArchivedChatsPage />}
                    {page === "extension" && <ExtensionPage id={surfaceId} onClose={() => setPage("extensions")} />}
                    {page === "vibemon" && <VibemonCenter />}
                  </SidebarInset>
                </>
              }
              main={
                <SidebarInset className="main-chat-surface main-workspace-surface flex min-h-0 flex-col">
                  <WorkspaceHeaderContext value={toolbar}>
                    <FileWorkspace cwd={session?.cwd ?? cwd} onChatInFolder={({ cwd }) => newChat(cwd)}>
                      <OpenFixtureFile file={file} />
                      {!leading && actionCards.length > 0 && (
                        <div className="mx-auto w-full max-w-3xl px-6 pt-12">{actionCards}</div>
                      )}
                      <div className="flex min-h-0 flex-1 flex-col">{chat}</div>
                      {driveTarget &&
                        createPortal(
                          <DrivePage
                            currentProject={cwd}
                            onSelectSession={select}
                            onOpenProject={(root) => Promise.resolve(newChat(root.localPath))}
                          />,
                          driveTarget
                        )}
                    </FileWorkspace>
                  </WorkspaceHeaderContext>
                </SidebarInset>
              }
            >
              <CommandPalette
                open={paletteOpen}
                onOpenChange={setPaletteOpen}
                onNewChat={() => newChat()}
                onOpenSettings={() => setPage("settings")}
                onOpenPlugins={() => setPage("extensions")}
                onOpenHotkeys={() => setHotkeysOpen(true)}
                onOpenExtension={(id) => {
                  setSurfaceId(id)
                  setPage("extension")
                }}
                onSelect={select}
              />
              {globalForms[0] && (
                <ElicitationFormDialog key={globalForms[0].id} action={globalForms[0]} total={globalForms.length} />
              )}
              <HotkeysDialog open={hotkeysOpen} onOpenChange={setHotkeysOpen} />
            </MainSidebarLayout>
          </WallpaperBackground>
        </WindowsMainWindowShell>
      )}
      {!["vibemonWindow", "vibemonBubble", "login"].includes(page) && <DesktopZoomFeedback />}
      <DriveDeleteConfirmation />
      <Toaster duration={Infinity} />
    </div>
  )
}
