/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { useIncognito } from "@/lib/incognito"
import { useTranslation } from "react-i18next"

const NAME_SKELETONS = [
  <Skeleton className="h-4 w-24" />,
  <Skeleton className="h-4 w-32" />,
  <Skeleton className="h-4 w-20" />,
  <Skeleton className="h-4 w-28" />,
  <Skeleton className="h-4 w-16" />,
  <Skeleton className="h-4 w-36" />,
]

export function TagListPlaceholder({ tags }: { tags: string[] | null }) {
  const { t } = useTranslation("torrents")
  const incognito = useIncognito()
  const names = (tags ?? []).slice(0, NAME_SKELETONS.length)
  const rows = names.length > 0 ? names : NAME_SKELETONS.map(() => null)

  return (
    <div className="space-y-2" aria-busy="true">
      <span className="sr-only">{t("dialogs.tagEditor.loadingTags")}</span>
      <div className="flex items-center justify-between">
        <Label>{t("dialogs.tagEditor.availableTags")}</Label>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled>
            {t("dialogs.tagEditor.reset")}
          </Button>
          <Button type="button" size="sm" variant="outline" disabled>
            {t("dialogs.tagEditor.clearAll")}
          </Button>
        </div>
      </div>
      <div className="h-48 overflow-hidden rounded-md border p-3">
        <div className="space-y-1">
          {rows.map((name, index) => (
            <div key={name ?? index} className="flex h-8 items-center justify-between gap-3 px-2">
              <div className="flex min-w-0 items-center gap-2">
                <Skeleton className="size-4 shrink-0" />
                {name === null ? NAME_SKELETONS[index] : (
                  <span className="truncate text-sm font-medium text-muted-foreground">{incognito.tag(name)}</span>
                )}
              </div>
              <Skeleton className="h-3 w-8 shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
