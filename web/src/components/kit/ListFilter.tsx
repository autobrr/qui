/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { OptionTabs } from "./OptionTabs"
import { LIST_FILTER_ALL, type ListFilterPick, type ListFilterState } from "./use-list-filter"

export interface ListFilterOption<V extends string> {
  value: V
  label: string
  count?: number
}

interface ListFilterProps<V extends string> {
  filter: ListFilterState<V>
  label: string
  options: readonly ListFilterOption<V>[]
  allLabel?: string
  allCount?: number
  phoneDropdown?: boolean
  children?: ReactNode
}

export function ListFilter<V extends string>({ filter, label, options, allLabel, allCount, phoneDropdown, children }: ListFilterProps<V>) {
  const { t, i18n } = useTranslation("common")
  const formatCount = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language), [i18n.resolvedLanguage, i18n.language])
  const counted = options.every(option => option.count !== undefined)
  const total = allCount ?? options.reduce((sum, option) => sum + (option.count ?? 0), 0)
  const items: { value: ListFilterPick<V>; label: string; count?: number }[] = [{ value: LIST_FILTER_ALL, label: allLabel ?? t("listFilter.all"), count: counted ? total : undefined }, ...options]
  return (
    <OptionTabs
      value={filter.value}
      onValueChange={filter.pick}
      label={label}
      phoneDropdown={phoneDropdown}
      options={items.map(item => ({
        value: item.value,
        label: (
          <>
            {item.label}
            {item.count !== undefined && <>{" "}<span className="tabular-nums text-muted-foreground">{formatCount.format(item.count)}</span></>}
          </>
        ),
      }))}
    >
      {children}
    </OptionTabs>
  )
}
