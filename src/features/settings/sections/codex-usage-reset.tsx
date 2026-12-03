import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import type { ResetCredit, ResetCreditAttempt, ResetCreditOutcome, ResetCredits } from "@/lib/codex-rate-limit-reset"

type Target = { creditId?: string }

export function CodexUsageReset({
  credits,
  disabled,
  redeem
}: {
  credits: ResetCredits
  disabled: boolean
  redeem: (attempt: ResetCreditAttempt) => Promise<ResetCreditOutcome>
}) {
  const { t, i18n } = useTranslation()
  const [target, setTarget] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const attempts = useRef(new Map<string | undefined, string>())
  const inFlight = useRef(false)
  const localDate = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    timeZoneName: "short"
  })

  const confirm = async (selected: Target) => {
    if (disabled || inFlight.current) return
    const key = attempts.current.get(selected.creditId) ?? crypto.randomUUID()
    attempts.current.set(selected.creditId, key)
    inFlight.current = true
    setBusy(true)
    try {
      const outcome = await redeem({ accountKey: credits.accountKey, idempotencyKey: key, ...selected })
      attempts.current.delete(selected.creditId)
      setTarget(null)
      if (outcome === "nothingToReset" || outcome === "noCredit") toast.info(t(`usage.reset.${outcome}`))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const row = (credit: ResetCredit | null) => (
    <div key={credit?.id ?? "summary"} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{t("usage.reset.full")}</p>
        {credit?.expiresAt != null && (
          <p className="text-xs text-muted-foreground">
            {t("usage.reset.expires", { time: localDate.format(credit.expiresAt * 1000) })}
          </p>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled || busy}
        onClick={() => setTarget(credit ? { creditId: credit.id } : {})}
      >
        {t("usage.reset.redeem")}
      </Button>
    </div>
  )

  return (
    <section aria-label={t("usage.reset.title")} className="mt-4 space-y-2 border-t pt-4">
      <h3 className="text-sm font-semibold">{t("usage.reset.title")}</h3>
      <p className="text-sm text-muted-foreground">{t("usage.reset.description")}</p>
      <p className="text-sm tabular-nums">{t("usage.reset.available", { count: credits.availableCount })}</p>
      {credits.availableCount > 0 && (credits.credits === null ? row(null) : credits.credits.map(row))}
      <Dialog open={target !== null} onOpenChange={(open) => !open && !busy && setTarget(null)}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{t("usage.reset.redeem")}</DialogTitle>
            <DialogDescription>{t("usage.reset.confirm")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setTarget(null)}>
              {t("actions.cancel")}
            </Button>
            <Button aria-busy={busy} disabled={disabled || busy} onClick={() => target && void confirm(target)}>
              {busy && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {t(busy ? "usage.reset.redeeming" : "usage.reset.redeem")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
