import type { ArchiveStatus, Preferences } from "@alwith/module-drive"
import { driveTranslator, useDrive } from "@alwith/module-drive/react"
import { emitTo } from "@tauri-apps/api/event"
import { confirm } from "@tauri-apps/plugin-dialog"
import { type ReactNode, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { SettingGroup, SettingRow } from "@/features/settings/sections/shared"

import { drive } from "./controller"

export function DriveIntegrations(): ReactNode {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith("zh")
  const t = driveTranslator(zh ? "zh-CN" : "en", "settings")
  const { connected, snapshot } = useDrive(drive)
  const [preferences, setPreferences] = useState<Preferences | null>(null)
  const [archive, setArchive] = useState<ArchiveStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!connected || !snapshot?.configured) {
      setPreferences(null)
      setArchive(null)
      return
    }
    let active = true
    setError(null)
    const load = async (): Promise<void> => {
      const [settings, status] = await Promise.all([
        drive.request({ type: "preferences" }),
        drive.request({ type: "archiveStatus" })
      ])
      if (settings.type !== "preferences" || status.type !== "archiveStatus")
        throw new Error("Invalid Drive integration settings")
      if (active) {
        setPreferences(settings.data)
        setArchive(status.data)
      }
    }
    const refresh = (): void => {
      void load().catch((cause: unknown) => {
        if (active) setError(String(cause))
      })
    }
    refresh()
    const timer = setInterval(refresh, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [connected, snapshot?.configured, snapshot?.generation])
  const change = (key: keyof Preferences, value: boolean): void => {
    if (!preferences || busy) return
    setBusy(true)
    setError(null)
    void (async () => {
      if (
        key === "sessionArchive" &&
        value &&
        !(await confirm(
          zh
            ? "开启后，每五分钟将 Codex 会话中的用户消息和助手文字回复上传到配置的云盘服务器。思考和工具记录不上传；可在会话菜单中排除私密会话。确认开启？"
            : "Upload Codex prompts and assistant text replies to the configured Drive server every five minutes? Reasoning and tool records are excluded. Private conversations can be excluded in the chat menu.",
          { title: t("archive.title"), kind: "warning" }
        ))
      )
        return
      const response = await drive.request({ type: "setPreferences", ...preferences, [key]: value })
      if (response.type !== "preferences") throw new Error("Invalid Drive preferences")
      setPreferences(response.data)
      if (key === "sessionArchive" && value) await emitTo("main", "drive:archive-sync")
    })()
      .catch((cause: unknown) => setError(String(cause)))
      .finally(() => setBusy(false))
  }
  return (
    <section className="py-4">
      <h3>{t("ai.title")}</h3>
      {error && (
        <div role="alert" className="text-sm text-destructive">
          {error}
        </div>
      )}
      <SettingGroup>
        <SettingRow
          title={t("archive.title")}
          desc={
            <div className="space-y-1">
              <span className="block">
                {zh
                  ? "经同意后每五分钟归档 Codex 的用户消息和助手文字回复。不保留本地会话副本；可在会话菜单中排除私密会话。"
                  : "Opt in to archive Codex prompts and assistant text replies every five minutes. No second local history is stored. Exclude private conversations in the chat menu."}
              </span>
              {archive && (
                <span className="block">
                  {t("archive.synced", { count: archive.synced })} ·{" "}
                  {t("archive.lastUpload", {
                    time: archive.lastUploadAt
                      ? new Date(archive.lastUploadAt).toLocaleString(i18n.language)
                      : t("archive.never")
                  })}
                </span>
              )}
              {archive?.lastError && (
                <span role="alert" className="block text-destructive">
                  {archive.lastError}
                </span>
              )}
            </div>
          }
        >
          <div className="flex flex-col items-end gap-2">
            <div className="flex h-[30px] items-center">
              <Switch
                aria-label={t("archive.title")}
                checked={preferences?.sessionArchive ?? false}
                disabled={!connected || busy || !preferences}
                onCheckedChange={(value) => change("sessionArchive", value)}
              />
            </div>
            {preferences?.sessionArchive && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void emitTo("main", "drive:archive-sync").catch((cause: unknown) => setError(String(cause)))
                }}
              >
                {t("archive.syncNow")}
              </Button>
            )}
          </div>
        </SettingRow>
        <SettingRow title={t("knowledge.title")} desc={t("knowledge.desc")}>
          <Switch
            aria-label={t("knowledge.title")}
            checked={preferences?.knowledgeInject ?? false}
            disabled={!connected || busy || !preferences}
            onCheckedChange={(value) => change("knowledgeInject", value)}
          />
        </SettingRow>
      </SettingGroup>
    </section>
  )
}
