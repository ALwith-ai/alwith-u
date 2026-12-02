import { Fragment } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"

export type PluginBreadcrumbLink = { title: string; onClick: () => void }

export function PluginBreadcrumbs({
  title,
  onCatalog,
  category
}: {
  title: string
  onCatalog: () => void
  category?: PluginBreadcrumbLink
}) {
  const { t } = useTranslation()
  const root = t("plugins.detail.root")
  const links = [{ title: root, onClick: onCatalog }, ...(category ? [category] : [])]
  return (
    <nav aria-label={root} className="flex min-w-0 items-center gap-1.5 text-[13px] leading-5 font-medium">
      {links.map(({ title, onClick }, index) => (
        <Fragment key={index}>
          <Button
            variant="link"
            size="sm"
            className="min-w-0 shrink justify-start border-x-0 px-0 leading-5 text-muted-foreground first:shrink-0 hover:text-foreground hover:no-underline"
            onClick={onClick}
          >
            <span className="truncate">{title}</span>
          </Button>
          <span aria-hidden="true" className="shrink-0 text-sm text-muted-foreground/50">
            /
          </span>
        </Fragment>
      ))}
      <span aria-current="page" className="truncate">
        {title}
      </span>
    </nav>
  )
}
