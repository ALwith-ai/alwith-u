import { getVersion } from "@tauri-apps/api/app"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useStore } from "zustand"

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/alwith-ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { chatWindowTransparency, setChatWindowTransparent } from "@/features/chat-window/transparency-preference"
import { predictionPreference, setPredictionsEnabled } from "@/features/chat/composer/prediction-preference"
import { ProjectAppIcon, useExternalApps } from "@/features/chat/open-in-editor"
import i18n, { isLanguageCode, LANGUAGES } from "@/lib/i18n"
import { currentPreferences, savePreference } from "@/lib/preferences"
import { formatEditableShortcut, parseEditableShortcut } from "@/lib/shortcut-formatter"

import { AutostartRow } from "./autostart-row"
import { ClipboardHistoryRow } from "./clipboard-history-row"
import { HostingRow } from "./hosting-row"
import { MachinesRow } from "./machines-row"
import { SandboxesRow } from "./sandboxes-row"
import { PreventSleepRow } from "./prevent-sleep-row"
import { RuntimeRow } from "./runtime-row"
import { SettingGroup, SettingRow } from "./shared"

export function GeneralSection() {
  const { t } = useTranslation()
  const predictions = useStore(predictionPreference, (state) => state.enabled)
  const chatWindowTransparent = useStore(chatWindowTransparency, (state) => state.transparent)
  const [savingTransparency, setSavingTransparency] = useState(false)
  const [savingPredictions, setSavingPredictions] = useState(false)
  const [version, setVersion] = useState("")
  useEffect(() => {
    void getVersion().then(setVersion)
  }, [])
  const apps = useExternalApps()
  const [externalEditor, setExternalEditor] = useState(() => currentPreferences().externalEditor)
  const [shortcut, setShortcut] = useState(() =>
    formatEditableShortcut(currentPreferences().chatWindowShortcut ?? "Alt+Space")
  )
  const [savingShortcut, setSavingShortcut] = useState(false)
  const activeEditor = apps?.find((app) => app.bundle_id === externalEditor) ?? apps?.[0]
  return (
    <SettingGroup>
      <SettingRow title={t("settings.versionLabel")}>
        <span className="block text-end text-sm text-muted-foreground">v{version}</span>
      </SettingRow>
      <SettingRow title={t("chatWindow.shortcut")} aligned>
        <div className="flex w-full items-center gap-2">
          <Input
            className="min-w-0 flex-1"
            aria-label={t("chatWindow.shortcut")}
            value={shortcut}
            placeholder={t("chatWindow.shortcutOff")}
            onChange={(event) => setShortcut(event.target.value)}
            onBlur={() => setShortcut(formatEditableShortcut(shortcut))}
            disabled={savingShortcut}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={savingShortcut}
            onClick={() => {
              setSavingShortcut(true)
              void import("@/lib/chat-window")
                .then(({ requestChatSurface }) =>
                  requestChatSurface("main", { type: "shortcut", shortcut: parseEditableShortcut(shortcut) })
                )
                .catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
                .finally(() => setSavingShortcut(false))
            }}
          >
            {t("chatWindow.shortcutSave")}
          </Button>
        </div>
      </SettingRow>
      <SettingRow title={t("chatWindow.transparent")}>
        <div className="flex justify-end">
          <Switch
            aria-label={t("chatWindow.transparent")}
            checked={chatWindowTransparent}
            disabled={savingTransparency}
            onCheckedChange={(transparent) => {
              setSavingTransparency(true)
              void setChatWindowTransparent(transparent)
                .catch((error: unknown) => toast.error(String(error)))
                .finally(() => setSavingTransparency(false))
            }}
          />
        </div>
      </SettingRow>
      <SettingRow title={t("settings.language")} aligned>
        <Select
          items={LANGUAGES.map((language) => ({ value: language.code, label: language.name }))}
          value={i18n.language}
          onValueChange={(value) => {
            if (!value || !isLanguageCode(value)) return
            void i18n.changeLanguage(value)
            void savePreference("language", value)
          }}
        >
          <SelectTrigger id="language" className="w-full" aria-label={t("settings.language")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {LANGUAGES.map((language) => (
                <SelectItem key={language.code} value={language.code}>
                  {language.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </SettingRow>
      {apps?.length !== 0 && (
        <SettingRow title={t("settings.externalEditor")} desc={t("settings.externalEditorDesc")} aligned>
          <Select
            disabled={apps === null}
            value={activeEditor?.bundle_id ?? ""}
            onValueChange={(value) => {
              if (!value) return
              setExternalEditor(value)
              void savePreference("externalEditor", value)
            }}
          >
            <SelectTrigger id="external-editor" className="w-full" aria-label={t("settings.externalEditor")}>
              <SelectValue>
                <ProjectAppIcon app={activeEditor} />
                {activeEditor?.name}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {apps?.map((app) => (
                  <SelectItem key={app.bundle_id} value={app.bundle_id}>
                    <span className="flex items-center gap-2">
                      <ProjectAppIcon app={app} />
                      {app.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </SettingRow>
      )}
      <SettingRow title={t("settings.composerPredictions")} desc={t("settings.composerPredictionsDesc")}>
        <div className="flex justify-end">
          <Switch
            aria-label={t("settings.composerPredictions")}
            checked={predictions}
            disabled={savingPredictions}
            onCheckedChange={(enabled) => {
              setSavingPredictions(true)
              void setPredictionsEnabled(enabled)
                .catch((error: unknown) => toast.error(String(error)))
                .finally(() => setSavingPredictions(false))
            }}
          />
        </div>
      </SettingRow>
      <RuntimeRow />
      <PreventSleepRow />
      <HostingRow />
      <MachinesRow />
      <SandboxesRow />
      <ClipboardHistoryRow />
      <AutostartRow />
    </SettingGroup>
  )
}
