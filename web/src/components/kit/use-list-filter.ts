/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readClientSetting, useClientSetting, useClientSettingsSettled } from "@/lib/client-settings"
import { useState } from "react"

export const LIST_FILTER_ALL = "all"

export type ListFilterPick<V extends string> = V | typeof LIST_FILTER_ALL

export interface ListFilterState<V extends string> {
  value: ListFilterPick<V>
  settled: boolean
  matches: (value: V) => boolean
  set: (value: ListFilterPick<V>) => void
  pick: (value: ListFilterPick<V>) => void
}

const SETTING = { defaultValue: LIST_FILTER_ALL, parse: parseSaved }

function parseSaved(raw: string): string {
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== "string") throw new Error("not a string")
  return parsed
}

export function readListFilter<const V extends string>(id: string, values: readonly V[]): ListFilterPick<V> {
  const saved = readClientSetting(`qui-list-filter:${id}`, SETTING)
  return values.find(candidate => candidate === saved) ?? LIST_FILTER_ALL
}

export function useListFilter<const V extends string>(
  id: string,
  values: readonly V[],
  { onPick }: { onPick?: (value: ListFilterPick<V>) => void } = {}
): ListFilterState<V> {
  const key = `qui-list-filter:${id}`
  const [saved, save] = useClientSetting<string>(key, SETTING)
  const settled = useClientSettingsSettled()
  const value = values.find(candidate => candidate === saved) ?? LIST_FILTER_ALL

  return {
    value,
    settled,
    matches: candidate => value === LIST_FILTER_ALL || candidate === value,
    set: save,
    pick: next => {
      if (!settled || readClientSetting(key, SETTING) === next) return
      save(next)
      onPick?.(next)
    },
  }
}

export function useLocalListFilter<const V extends string>(
  { onPick }: { onPick?: (value: ListFilterPick<V>) => void } = {}
): ListFilterState<V> {
  const [value, setValue] = useState<ListFilterPick<V>>(LIST_FILTER_ALL)

  return {
    value,
    settled: true,
    matches: candidate => value === LIST_FILTER_ALL || candidate === value,
    set: setValue,
    pick: next => {
      if (next === value) return
      setValue(next)
      onPick?.(next)
    },
  }
}
