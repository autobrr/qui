/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { LIST_FILTER_ALL, type ListFilterState } from "./use-list-filter"

export interface ListFilterOption<V extends string> {
  value: V
  label: string
  count?: number
}

interface ListFilterProps<V extends string> {
  filter: ListFilterState<V>
  label: string
  options: readonly ListFilterOption<V>[]
}

export function ListFilter<V extends string>({ filter, label, options }: ListFilterProps<V>) {
  const { t, i18n } = useTranslation("common")
  const formatCount = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language), [i18n.resolvedLanguage, i18n.language])
  const counted = options.every(option => option.count !== undefined)
  const total = options.reduce((sum, option) => sum + (option.count ?? 0), 0)
  const items = [{ value: LIST_FILTER_ALL, label: t("listFilter.all"), count: counted ? total : undefined }, ...options]

  return (
    <div className="min-w-0 overflow-x-auto">
      <Tabs
        value={filter.value}
        onValueChange={raw => filter.pick(options.find(option => option.value === raw)?.value ?? LIST_FILTER_ALL)}
      >
        <TabsList aria-label={label} className="max-sm:w-max max-sm:min-w-full">
          {items.map(item => (
            <TabsTrigger
              key={item.value}
              value={item.value}
              disabled={!filter.settled}
              className="gap-1.5 px-3 max-sm:gap-1 max-sm:px-1.5 max-sm:text-xs"
            >
              {item.label}
              {item.count !== undefined && <>{" "}<span className="tabular-nums text-muted-foreground">{formatCount.format(item.count)}</span></>}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}
