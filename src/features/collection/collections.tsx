import {
  CollectionHostProvider,
  CollectionProvider,
  type CollectionStore,
  createCollectionStore
} from "@alwith/module-chat/collections"
import { type ReactNode, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { errorMessage } from "@/lib/background-errors"
import { isMac } from "@/lib/platform"
import { settingsStore } from "@/lib/settings-store"

const key = "collections.data"
const report = (error: unknown) => toast.error(errorMessage(error))

let store: CollectionStore | undefined
/**
 * The window's collections, kept in the settings store that every window shares. Only organization
 * preferences are saved; Codex remains the session authority. Created on first use, once settings can be read.
 */
export function collections(): CollectionStore {
  store ??= createCollectionStore(
    {
      load: async () => (await settingsStore.read()).values[key] ?? null,
      // The revision read just before makes a change from another window a refusal instead of an overwrite.
      save: async (data) => {
        const snapshot = await settingsStore.read()
        await settingsStore.write({ action: "update", expectedRevision: snapshot.revision, changes: { [key]: data } })
      },
      subscribe: (listener) =>
        settingsStore.subscribe((keys) => {
          if (keys.includes(key)) listener()
        })
    },
    { reportError: report }
  )
  return store
}

/** For code outside a component; the same serialized dispatch the components use. */
export const dispatchCollection: CollectionStore["dispatch"] = (action) => collections().dispatch(action)

/** For code outside a component: a failed collection action is said, not repeated. */
export function reportCollection(promise: Promise<unknown>): void {
  void promise.catch(report)
}

/** Collections for the panel, pickers and row actions of one window, with U's strings and emoji data. */
export function CollectionsProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const language = i18n.language
  const host = useMemo(
    () => ({
      t: (key: string, values?: Record<string, unknown>) => i18n.t(key, { ...values, ns: "alwithChat" }),
      i18n: { language },
      reportError: report,
      isMac: isMac(),
      emojibaseUrl: "/emojibase"
    }),
    [i18n, language]
  )
  return (
    <CollectionProvider store={collections()}>
      <CollectionHostProvider host={host}>{children}</CollectionHostProvider>
    </CollectionProvider>
  )
}
