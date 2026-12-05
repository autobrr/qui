/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Loader2 } from "lucide-react"
import { useState, useSyncExternalStore } from "react"
import { useTranslation } from "react-i18next"

import { SearchScopeEntries, type ScopeEntry } from "@/components/torrents/SearchScopeEntries"
import { formatCount } from "@/lib/utils"

function subscribeToSeconds(onTick: () => void) {
  const timer = window.setInterval(onTick, 1000)
  return () => window.clearInterval(timer)
}

function useSecondsSince(start: number): number {
  return useSyncExternalStore(subscribeToSeconds, () => Math.floor((Date.now() - start) / 1000))
}

export function CrossSeedSearchProgress({ entries }: { entries: ScopeEntry[] }) {
  const { t } = useTranslation("torrents")
  const [startedAt] = useState(Date.now)
  const seconds = useSecondsSince(startedAt)
  const asked = entries.filter(entry => entry.picked).map((entry): ScopeEntry => ({ ...entry, status: "will_ask", note: undefined, attention: false }))

  return (
    <div role="status" className="space-y-3 border-t pt-4">
      <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>{asked.length > 0 ? t("crossSeedDialog.searchingCount", { count: asked.length, seconds: formatCount(seconds) }) : t("crossSeedDialog.searchingIndexers")}</span>
      </div>
      {asked.length > 0 && <SearchScopeEntries entries={asked} disabled />}
    </div>
  )
}
