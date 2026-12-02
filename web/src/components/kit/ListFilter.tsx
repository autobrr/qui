/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { useFitsWidth } from "./use-fits-width"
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
  children?: ReactNode
}

export function ListFilter<V extends string>({ filter, label, options, children }: ListFilterProps<V>) {
  const { t, i18n } = useTranslation("common")
  const formatCount = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage ?? i18n.language), [i18n.resolvedLanguage, i18n.language])
  const counted = options.every(option => option.count !== undefined)
  const total = options.reduce((sum, option) => sum + (option.count ?? 0), 0)
  const items = [{ value: LIST_FILTER_ALL, label: t("listFilter.all"), count: counted ? total : undefined }, ...options]
  const [row, setRow] = useState<HTMLDivElement | null>(null)
  const [ruler, setRuler] = useState<HTMLDivElement | null>(null)
  const fits = useFitsWidth(ruler, row)
  const pick = (raw: string) => filter.pick(options.find(option => option.value === raw)?.value ?? LIST_FILTER_ALL)

  const itemText = (item: typeof items[number]) => (
    <>
      {item.label}
      {item.count !== undefined && <>{" "}<span className="tabular-nums text-muted-foreground">{formatCount.format(item.count)}</span></>}
    </>
  )
  return (
    <div ref={setRow} className="relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div
        aria-hidden={!fits}
        inert={!fits}
        className={fits ? "min-w-0 max-w-full" : "pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"}
      >
        <div ref={setRuler} className="w-max">
          <Tabs value={filter.value} onValueChange={pick}>
            <TabsList aria-label={label}>
              {items.map(item => (
                <TabsTrigger key={item.value} value={item.value} disabled={!filter.settled} className="gap-1.5 px-3">
                  {itemText(item)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      </div>
      {!fits && (
        <Select value={filter.value} onValueChange={pick} disabled={!filter.settled}>
          <SelectTrigger aria-label={label} className="max-sm:w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map(item => <SelectItem key={item.value} value={item.value}>{itemText(item)}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {children && <div className="flex min-w-0 grow basis-80 items-center gap-2">{children}</div>}
    </div>
  )
}
