import { listen } from "@tauri-apps/api/event"
import { Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { commands } from "@/bindings"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { logEnterpriseError, traceEnterprise } from "@/features/auth/enterprise-diagnostics"
import { type EnterpriseFailure, enterpriseFailure, parseEnterpriseError } from "@/features/auth/enterprise-failure"
import {
  enterpriseLoginAvailable,
  type EnterpriseRenewal,
  type EnterpriseStatus,
  parseEnterpriseRenewal,
  parseEnterpriseStatus
} from "@/features/auth/enterprise-status"
import { requestEnterpriseProviderRefresh, usePlatformAuth } from "@/features/auth/store"
import { openExternal } from "@/lib/open"

import { SettingGroup, SettingRow } from "./shared"

function enterpriseGeneration(value: unknown): number {
  if (typeof value !== "object" || value === null || !("generation" in value) || typeof value.generation !== "number")
    throw new Error("Enterprise account is not ready")
  return value.generation
}
export function EnterpriseSection() {
  const { t } = useTranslation()
  const user = usePlatformAuth((state) => state.user)
  const account = user?.user_uuid
  const [status, setStatus] = useState<EnterpriseStatus | null>(null)
  const [renewal, setRenewal] = useState<EnterpriseRenewal | null>(null)
  const [error, setError] = useState<EnterpriseFailure | null>(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [pending, setPending] = useState<{
    state: string
    generation: number
  } | null>(null)
  useEffect(() => {
    let active = true
    let checking = false
    let lastFailure: string | null = null
    setBusy(false)
    setConfirm(false)
    setError(null)
    setStatus(null)
    setRenewal(null)
    setPending(null)
    const check = async () => {
      if (!account || checking) return
      checking = true
      try {
        const native = await commands.enterpriseStatus()
        if (!active || usePlatformAuth.getState().user !== user) return
        const server = parseEnterpriseStatus(native)
        const parsed = parseEnterpriseRenewal(native)
        setStatus(server)
        setRenewal(parsed)
        setError(null)
        if (!parsed.error) lastFailure = null
        if (parsed.error) {
          if (lastFailure !== parsed.error.message) logEnterpriseError("renewal-status", parsed.error)
          lastFailure = parsed.error.message
        }
        if (enterpriseLoginAvailable(server, parsed)) setPending(null)
      } catch (reason) {
        const failure = String(reason)
        if (lastFailure !== failure) logEnterpriseError("settings-status", reason)
        lastFailure = failure
        if (active) setError(enterpriseFailure(reason))
      } finally {
        checking = false
      }
    }
    void check()
    const interval = setInterval(() => void check(), 3000)
    const focus = () => void check()
    window.addEventListener("focus", focus)
    return () => {
      active = false
      clearInterval(interval)
      window.removeEventListener("focus", focus)
    }
  }, [account, user, revision])

  useEffect(() => {
    if (!pending) return
    let active = true
    const stop = listen<Record<string, unknown>>("enterprise:event", ({ payload }) => {
      if (
        !active ||
        payload.type !== "enterpriseLoginCompleted" ||
        payload.accountId !== account ||
        payload.generation !== pending.generation
      )
        return
      setPending(null)
      const failure = parseEnterpriseError(payload.error)
      if (failure) logEnterpriseError("login-completed", failure)
      setError(failure && enterpriseFailure(failure))
      setRevision((value) => value + 1)
    })
    void stop.catch((reason) => {
      logEnterpriseError("settings-events", reason)
      if (active) setError(enterpriseFailure(reason))
    })
    return () => {
      active = false
      void stop.then((unlisten) => unlisten()).catch(() => {})
    }
  }, [account, pending])

  async function run(action: "login" | "logout" | "cancel") {
    const identity = usePlatformAuth.getState().user
    const current = () => usePlatformAuth.getState().user === identity
    setBusy(true)
    setError(null)
    try {
      if (action === "login") {
        await traceEnterprise("refresh-enterprise", requestEnterpriseProviderRefresh)
        if (!current()) return
        const fresh = await commands.enterpriseStatus()
        if (!current()) return
        const generation = enterpriseGeneration(fresh)
        const result = await traceEnterprise("begin-browser", () => commands.enterpriseBegin(generation))
        if (
          typeof result !== "object" ||
          result === null ||
          Array.isArray(result) ||
          typeof result.authorization_url !== "string" ||
          typeof result.state !== "string"
        )
          throw new Error("Invalid enterprise login response")
        if (!current()) return
        setPending({ state: result.state, generation })
        const authorizationUrl = result.authorization_url
        await traceEnterprise("open-browser", () => openExternal(authorizationUrl))
      } else if (action === "cancel") {
        if (!current()) return
        if (pending !== null) await commands.enterpriseCancel(pending.generation, pending.state)
        setPending(null)
      } else {
        const fresh = await commands.enterpriseStatus()
        if (!current()) return
        await commands.enterpriseLogout(enterpriseGeneration(fresh))
        if (!current()) return

        setConfirm(false)
        setRevision((value) => value + 1)
      }
    } catch (reason) {
      logEnterpriseError(`settings-${action}`, reason)
      if (current()) setError(enterpriseFailure(reason))
    } finally {
      if (current()) setBusy(false)
    }
  }
  const authorized = !error && status !== null && renewal !== null && enterpriseLoginAvailable(status, renewal)
  // A lapsed sign-in is a known state with one answer, the sign-in button; the rest can be retried.
  const failure = error ?? (renewal?.error ? enterpriseFailure(renewal.error) : null)
  const label =
    error && error !== "signIn"
      ? t("enterprise.unknown")
      : authorized
        ? (status.email ?? t("enterprise.authorized"))
        : pending !== null
          ? t("enterprise.pending")
          : status === null
            ? t("enterprise.checking")
            : !status.enabled
              ? t("enterprise.disabled")
              : t("enterprise.signedOut")
  return (
    <SettingGroup>
      <SettingRow title={t("enterprise.title")} desc={label}>
        <div className="flex gap-2">
          {pending !== null ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void run("cancel")}>
              {t("enterprise.cancel")}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !account || (!error && status === null) || status?.enabled === false}
              onClick={() => (authorized ? setConfirm(true) : void run("login"))}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {t(authorized ? "enterprise.logout" : "enterprise.login")}
            </Button>
          )}
          {error && error !== "signIn" && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setRevision((value) => value + 1)}>
              {t("actions.retry")}
            </Button>
          )}
        </div>
      </SettingRow>
      {authorized && <p className="mt-3 text-xs leading-5 text-muted-foreground">{t("enterprise.accountHint")}</p>}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {t(`enterprise.failure.${failure}`)}
        </p>
      )}
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("enterprise.logout")}</DialogTitle>
            <DialogDescription>{t("enterprise.logoutHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
              {t("enterprise.cancel")}
            </Button>
            <Button disabled={busy} onClick={() => void run("logout")}>
              {t("enterprise.logout")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingGroup>
  )
}
