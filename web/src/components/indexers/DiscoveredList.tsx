/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Check } from "lucide-react"
import { useTranslation } from "react-i18next"

import { EmptyTile } from "@/components/kit/EmptyTile"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { cn, formatCount } from "@/lib/utils"
import type { JackettIndexer, TorznabIndexer } from "@/types"

export type DiscoveredIndexer = JackettIndexer & { rowKey: string; existing?: TorznabIndexer }

export type RowOutcome = { ok: true } | { ok: false; error: string }

interface DiscoveredListProps {
  rows: readonly DiscoveredIndexer[]
  selected: ReadonlySet<string>
  outcomes: ReadonlyMap<string, RowOutcome>
  locked: boolean
  onSelect: (selected: ReadonlySet<string>) => void
}

const CHECKBOX_TAP = "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-3"

export function DiscoveredList({ rows, selected, outcomes, locked, onSelect }: DiscoveredListProps) {
  const { t } = useTranslation("settings")
  const open = rows.filter((row) => outcomes.get(row.rowKey)?.ok !== true)
  const allSelected = open.length > 0 && open.every((row) => selected.has(row.rowKey))

  if (rows.length === 0) {
    return <EmptyTile title={t("indexers.autodiscovery.noIndexersFound")} />
  }

  const toggle = (rowKey: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(rowKey)
    else next.delete(rowKey)
    onSelect(next)
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="max-sm:h-10"
          disabled={locked || open.length === 0}
          onClick={() => onSelect(allSelected ? new Set() : new Set(open.map((row) => row.rowKey)))}
        >
          {t(allSelected ? "indexers.autodiscovery.buttons.deselectAll" : "indexers.autodiscovery.buttons.selectAll")}
        </Button>
        <span className="ml-auto text-sm tabular-nums text-muted-foreground">
          {t("indexers.autodiscovery.selectionCount", { selected: formatCount(selected.size), total: formatCount(rows.length) })}
        </span>
      </div>
      <ul className="divide-y rounded-lg border">
        {rows.map((indexer) => {
          const outcome = outcomes.get(indexer.rowKey)
          return (
            <li key={indexer.rowKey} className="flex items-start gap-3 px-3 py-3">
              {outcome?.ok ? (
                <Check aria-label={t("indexers.autodiscovery.imported")} className="mt-0.5 size-4 shrink-0 text-success" />
              ) : (
                <Checkbox
                  id={indexer.rowKey}
                  checked={selected.has(indexer.rowKey)}
                  disabled={locked}
                  onCheckedChange={(on) => toggle(indexer.rowKey, on === true)}
                  className={cn("mt-0.5", CHECKBOX_TAP)}
                />
              )}
              <label htmlFor={indexer.rowKey} className="min-w-0 flex-1 cursor-pointer">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-medium [overflow-wrap:anywhere]">{indexer.name}</span>
                  {indexer.existing && (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs text-primary">{t("indexers.autodiscovery.willUpdate")}</span>
                  )}
                </span>
                {indexer.description && <span className="mt-0.5 block text-xs text-muted-foreground">{indexer.description}</span>}
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {[
                    `${t("indexers.autodiscovery.typeLabel")} ${indexer.type}`,
                    indexer.backend && t(`indexers.dialog.backends.${indexer.backend}`),
                    !indexer.configured && t("indexers.autodiscovery.notConfigured"),
                  ].filter(Boolean).join(" · ")}
                </span>
                {outcome?.ok === false && <span role="alert" className="mt-1 block text-xs text-destructive break-words">{outcome.error}</span>}
              </label>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
