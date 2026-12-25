/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { ListFilter } from "@/components/kit/ListFilter"
import { LIST_FILTER_ALL, useLocalListFilter } from "@/components/kit/use-list-filter"
import type { Instance } from "@/types"

import type { RunFacts } from "./run-facts"
import { usePendingLibraryRun } from "./run-now"
import { libraryRunSource } from "./run-source"
import { RunHistory } from "./RunHistory"

export function LibraryRunHistory({ instances }: { instances: readonly Pick<Instance, "id" | "name">[] }) {
  const { t } = useTranslation("crossseed")
  const filter = useLocalListFilter<string>()
  const several = instances.length > 1
  const picked = several ? instances.find(instance => String(instance.id) === filter.value)?.id : undefined
  const source = useMemo(() => libraryRunSource(picked), [picked])
  const instancesOf = ({ library }: RunFacts) => {
    if (!library || library.source || picked !== undefined) return undefined
    if (library.sources.length > 0) return library.sources.map(({ instanceName }) => instanceName).join(", ")
    return several ? instances.find(instance => instance.id === library.instanceId)?.name : undefined
  }
  return (
    <RunHistory
      source={source}
      title={t("runHistory.libraryTitle")}
      dialogTitle={time => t("runHistory.dialog.libraryTitle", { time })}
      pendingRun={usePendingLibraryRun(picked)}
      failedLabel={several ? t("runHistory.filters.failedOrWarnings") : undefined}
      instancesOf={instancesOf}
      scopeFilter={several && (
        <ListFilter
          filter={{ ...filter, value: picked === undefined ? LIST_FILTER_ALL : filter.value }}
          label={t("runHistory.source.filterLabel")}
          allLabel={t("runHistory.source.all")}
          phoneDropdown
          options={instances.map(instance => ({ value: String(instance.id), label: instance.name }))}
        />
      )}
    />
  )
}
