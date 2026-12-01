/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { useTorrentListEmptyMessage } from "@/hooks/useTorrentListEmptyMessage"
import type { TorrentListNarrowing } from "@/hooks/useTorrentListNarrowing"
import { useTranslation } from "react-i18next"

interface TorrentListEmptyStateProps {
  narrowing: TorrentListNarrowing
}

export function TorrentListEmptyState({ narrowing: { active, clear } }: TorrentListEmptyStateProps) {
  const { t } = useTranslation("torrents")
  const message = useTorrentListEmptyMessage(active)
  const hasSearch = active.includes("search")
  const hasFilters = active.length > (hasSearch ? 1 : 0)
  const label = hasFilters && hasSearch? t("filterSidebar.clearFiltersAndSearch"): hasFilters? t("columnFilter.clearFilters"): t("common:header.clearSearch")

  return (
    <div className="text-center animate-in zoom-in-95 duration-300 text-muted-foreground space-y-3">
      <p>{message}</p>
      {active.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => clear(active)}>
          {label}
        </Button>
      )}
    </div>
  )
}
