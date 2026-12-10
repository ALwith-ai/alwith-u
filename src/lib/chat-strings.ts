import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import i18n from "@/lib/i18n"

/** The chat module's own strings, in the application's language. */
export const chatT = (key: string, values?: Record<string, unknown>): string =>
  i18n.t(key, { ...values, ns: "alwithChat" })

/** What every chat module host starts from; a new object when the language changes, so surfaces render again. */
export function useChatStrings() {
  const language = useTranslation().i18n.language
  return useMemo(() => ({ t: chatT, i18n: { language } }), [language])
}
