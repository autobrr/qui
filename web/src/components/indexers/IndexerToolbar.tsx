/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ArrowDownWideNarrow, ArrowUpNarrowWide, Loader2, MoreHorizontal, SlidersHorizontal, TestTube, Trash2 } from "lucide-react"
import { useId, useState } from "react"
import { useTranslation } from "react-i18next"

import {
  activeFilterCount,
  BACKEND_VALUES,
  clearFilters,
  STATUS_VALUES,
  TEST_VALUES,
  type IndexerFilterCounts,
  type IndexerFilters,
  type IndexerSort
} from "@/components/indexers/indexer-view"
import { Editor } from "@/components/kit/Editor"
import { ListFilter, type ListFilterOption } from "@/components/kit/ListFilter"
import type { ListFilterState } from "@/components/kit/use-list-filter"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { formatCount } from "@/lib/utils"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useIsPhone } from "@/hooks/useMediaQuery"

const STATUS_LABEL_KEYS = {
  enabled: "indexers.table.filterEnabled",
  disabled: "indexers.table.filterDisabled",
} as const satisfies Record<typeof STATUS_VALUES[number], string>

const TEST_LABEL_KEYS = {
  ok: "indexers.table.working",
  error: "indexers.table.failed",
  untested: "indexers.table.untested",
} as const satisfies Record<typeof TEST_VALUES[number], string>

const BACKEND_LABEL_KEYS = {
  jackett: "indexers.table.filterJackett",
  prowlarr: "indexers.table.filterProwlarr",
  native: "indexers.table.filterNative",
} as const satisfies Record<typeof BACKEND_VALUES[number], string>

const SORT_FIELDS = [
  { value: "priority", labelKey: "indexers.table.priority" },
  { value: "name", labelKey: "indexers.table.name" },
  { value: "backend", labelKey: "indexers.table.backend" },
  { value: "status", labelKey: "indexers.table.status" },
] as const satisfies readonly { value: IndexerSort["field"]; labelKey: string }[]

interface IndexerToolbarProps {
  summary: string
  filters: IndexerFilters
  counts: IndexerFilterCounts
  sort: IndexerSort
  onSortChange: (sort: IndexerSort) => void
  testLabel: string
  onTestAll: () => void
  testing: boolean
  onDeleteAll: () => void
}

export function IndexerToolbar({ summary, filters, counts, sort, onSortChange, testLabel, onTestAll, testing, onDeleteAll }: IndexerToolbarProps) {
  const { t } = useTranslation("settings")
  const phone = useIsPhone()
  const [panelOpen, setPanelOpen] = useState(false)
  const filterCount = activeFilterCount(filters)

  const trigger = (
    <Button variant="outline" size="sm" className="relative max-sm:size-10 max-sm:px-0" onClick={phone ? () => setPanelOpen(true) : undefined}>
      <SlidersHorizontal />
      <span className="max-sm:sr-only">{t("indexers.table.sortAndFilter")}</span>
      {filterCount > 0 && (
        <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1 text-xs tabular-nums text-primary-foreground max-sm:absolute max-sm:-top-1.5 max-sm:-right-1.5">
          {formatCount(filterCount)}
        </span>
      )}
    </Button>
  )
  const panel = <SortAndFilters filters={filters} counts={counts} sort={sort} onSortChange={onSortChange} />
  const clear = (
    <Button type="button" variant={phone ? "outline" : "ghost"} size={phone ? "default" : "sm"} disabled={!filters.status.settled} onClick={() => clearFilters(filters)}>
      {t("indexers.table.clearFilters")}
    </Button>
  )

  return (
    <div className="flex items-center gap-2">
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">{summary}</p>

      {phone ? (
        <>
          {trigger}
          <Editor
            open={panelOpen}
            onOpenChange={setPanelOpen}
            title={t("indexers.table.sortAndFilter")}
            secondaryActions={filterCount > 0 ? clear : undefined}
          >
            {panel}
          </Editor>
        </>
      ) : (
        <Popover open={panelOpen} onOpenChange={setPanelOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent align="end" collisionPadding={16} className="w-96 p-0">
            <div className="p-4">{panel}</div>
            {filterCount > 0 && <div className="flex justify-end border-t p-2">{clear}</div>}
          </PopoverContent>
        </Popover>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="size-8 max-sm:size-10" aria-label={t("common:kit.moreActions")}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem className="pointer-coarse:py-2.5" disabled={testing} onSelect={onTestAll}>
            {testing ? <Loader2 className="animate-spin" /> : <TestTube />}
            {testLabel}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" className="pointer-coarse:py-2.5" onSelect={onDeleteAll}>
            <Trash2 />
            {t("indexers.page.deleteAll")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

interface SortAndFiltersProps {
  filters: IndexerFilters
  counts: IndexerFilterCounts
  sort: IndexerSort
  onSortChange: (sort: IndexerSort) => void
}

function SortAndFilters({ filters, counts, sort, onSortChange }: SortAndFiltersProps) {
  const { t } = useTranslation("settings")
  const sortLabelId = useId()
  const ascending = sort.direction === "asc"

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <span id={sortLabelId} className="text-xs font-medium text-muted-foreground">{t("indexers.table.sortBy")}</span>
        <div className="flex items-center gap-2">
          <Select
            value={sort.field}
            onValueChange={(raw) => onSortChange({ ...sort, field: SORT_FIELDS.find((option) => option.value === raw)?.value ?? sort.field })}
          >
            <SelectTrigger aria-labelledby={sortLabelId} className="min-w-0 flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_FIELDS.map((option) => (
                <SelectItem key={option.value} value={option.value}>{t(option.labelKey)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            onClick={() => onSortChange({ ...sort, direction: ascending ? "desc" : "asc" })}
          >
            {ascending ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />}
            <span className="sr-only">{t("indexers.table.order")}: </span>
            {t(ascending ? "indexers.table.sortAscending" : "indexers.table.sortDescending")}
          </Button>
        </div>
      </div>
      <div className="space-y-4 border-t pt-4">
        <FilterGroup
          label={t("indexers.table.filterStatus")}
          filter={filters.status}
          options={STATUS_VALUES.map((value) => ({ value, label: t(STATUS_LABEL_KEYS[value]), count: counts.status[value] }))}
        />
        <FilterGroup
          label={t("indexers.table.filterTestStatus")}
          filter={filters.test}
          options={TEST_VALUES.map((value) => ({ value, label: t(TEST_LABEL_KEYS[value]), count: counts.test[value] }))}
        />
        <FilterGroup
          label={t("indexers.table.filterBackend")}
          filter={filters.backend}
          options={BACKEND_VALUES.map((value) => ({ value, label: t(BACKEND_LABEL_KEYS[value]), count: counts.backend[value] }))}
        />
      </div>
    </div>
  )
}

interface FilterGroupProps<V extends string> {
  label: string
  filter: ListFilterState<V>
  options: readonly ListFilterOption<V>[]
}

function FilterGroup<V extends string>({ label, filter, options }: FilterGroupProps<V>) {
  return (
    <div className="space-y-1.5">
      <p aria-hidden className="text-xs font-medium text-muted-foreground">{label}</p>
      <ListFilter filter={filter} label={label} options={options} />
    </div>
  )
}
