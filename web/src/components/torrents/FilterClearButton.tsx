/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu"
import { ALL_NARROWINGS, useTorrentListNarrowing } from "@/hooks/useTorrentListNarrowing"
import { ChevronDown } from "lucide-react"
import { useTranslation } from "react-i18next"

interface FilterClearButtonProps {
  instanceId: number
}

export function FilterClearButton({ instanceId }: FilterClearButtonProps) {
  const { t } = useTranslation("torrents")
  const { active, clear } = useTorrentListNarrowing(instanceId)
  const hasSidebarFilters = active.includes("sidebar")
  const hasColumnFilters = active.includes("columns")

  if (!hasSidebarFilters && !hasColumnFilters) return null

  return (
    <div className="flex shrink-0 items-center text-xs text-muted-foreground">
      <button
        type="button"
        onClick={() => clear(["sidebar", "columns"])}
        className="rounded-l px-1 py-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("columnFilter.clearFilters")}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="rounded-r border-l px-1 py-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={t("filterSidebar.clearOptions")}
          >
            <ChevronDown className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!hasSidebarFilters} onSelect={() => clear(["sidebar"])}>
            {t("filterSidebar.clearSidebarFilters")}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!hasColumnFilters} onSelect={() => clear(["columns"])}>
            {t("filterSidebar.clearColumnFilters")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!active.includes("search")}
            onSelect={() => clear(ALL_NARROWINGS)}
          >
            {t("filterSidebar.clearFiltersAndSearch")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
