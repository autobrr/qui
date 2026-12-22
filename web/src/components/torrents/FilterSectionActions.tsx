/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { ListChevronsDownUp, ListChevronsUpDown, Plus } from "lucide-react"
import { useTranslation } from "react-i18next"

interface FilterSectionActionsProps {
  createLabel: string
  onCreate: () => void
  readOnly: boolean
  hiddenCount: number
  showHidden: boolean
  onToggleHidden: () => void
  dense: boolean
}

export function FilterSectionActions({ createLabel, onCreate, readOnly, hiddenCount, showHidden, onToggleHidden, dense }: FilterSectionActionsProps) {
  const { t } = useTranslation("torrents")
  const actionClass = cn(
    "flex items-center gap-1 rounded transition-colors hover:bg-muted/50 hover:text-foreground",
    dense ? "py-0.5" : "py-1.5"
  )
  const hiddenLabel = showHidden ? t("filterSidebar.hideEmpty") : t("filterSidebar.showEmptyCount", { count: hiddenCount })
  const HiddenIcon = showHidden ? ListChevronsDownUp : ListChevronsUpDown

  return (
    <div className="@container flex flex-wrap items-center justify-between gap-x-1.5 text-xs text-muted-foreground">
      <Tooltip disabled={!readOnly}>
        <TooltipTrigger asChild>
          <span className={cn("inline-flex", readOnly && "cursor-not-allowed")} tabIndex={readOnly ? 0 : undefined}>
            <button
              type="button"
              className={cn(actionClass, readOnly && "pointer-events-none opacity-60")}
              disabled={readOnly}
              onClick={onCreate}
            >
              <Plus className={cn("size-3 shrink-0", hiddenCount > 0 && "hidden @[12.5rem]:block")} />
              {createLabel}
            </button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{t("filterSidebar.unavailableUnifiedView")}</TooltipContent>
      </Tooltip>
      {hiddenCount > 0 && (
        <button type="button" className={actionClass} onClick={onToggleHidden}>
          <HiddenIcon className="hidden size-3.5 shrink-0 @[14rem]:block" />
          {hiddenLabel}
        </button>
      )}
    </div>
  )
}
