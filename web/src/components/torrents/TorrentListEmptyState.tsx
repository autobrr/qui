/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Button } from "@/components/ui/button"
import { useTorrentListEmptyMessage } from "@/hooks/useTorrentListEmptyMessage"
import type { TorrentListNarrowing } from "@/hooks/useTorrentListNarrowing"
import { Plus } from "lucide-react"
import { useTranslation } from "react-i18next"

interface TorrentListEmptyStateProps {
  narrowing: Pick<TorrentListNarrowing, "active" | "clear">
  onAddTorrent?: () => void
  showDropHint?: boolean
}

export function TorrentListEmptyState({ narrowing: { active, clear }, onAddTorrent, showDropHint = false }: TorrentListEmptyStateProps) {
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
      {active.length === 0 && onAddTorrent && (
        <div className="pointer-events-auto">
          <Button size="sm" onClick={onAddTorrent}>
            <Plus aria-hidden="true" />
            {t("emptyState.addTorrent")}
          </Button>
        </div>
      )}
      {active.length === 0 && showDropHint && <p className="text-xs">{t("dropZone.overlayMessage")}</p>}
    </div>
  )
}
