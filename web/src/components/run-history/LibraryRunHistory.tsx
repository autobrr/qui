/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListFilter } from "@/components/kit/ListFilter"
import { useListFilter } from "@/components/kit/use-list-filter"
import type { Instance } from "@/types"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import { runWithCurrentInstance, type RunFacts } from "./run-facts"
import { usePendingLibraryRun } from "./run-now"
import { libraryRunSource } from "./run-source"
import { RunHistory } from "./RunHistory"

interface LibraryRunHistoryProps {
  instances: readonly Pick<Instance, "id" | "name">[]
  currentInstanceId?: number
}

export function LibraryRunHistory({ instances, currentInstanceId }: LibraryRunHistoryProps) {
  const { t } = useTranslation("crossseed")
  const several = instances.length > 1
  const filter = useListFilter("cross-seed-library-instance", several ? instances.map(instance => String(instance.id)) : [])
  const pickedInstance = instances.find(instance => String(instance.id) === filter.value)
  const picked = pickedInstance?.id
  const source = useMemo(() => libraryRunSource(picked), [picked])
  const instancesOf = ({ library }: RunFacts) => {
    if (!library || library.source || picked !== undefined) return undefined
    if (library.sources.length > 2) return t("runHistory.source.count", { count: library.sources.length })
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
      shownAs={facts => runWithCurrentInstance(facts, currentInstanceId)}
      scopeName={pickedInstance?.name}
      withScopeFilter={several ? outcomeFilter => (
        <ListFilter
          filter={filter}
          label={t("runHistory.source.filterLabel")}
          allLabel={t("runHistory.source.all")}
          phoneDropdown
          options={instances.map(instance => ({ value: String(instance.id), label: instance.name }))}
        >
          {outcomeFilter && <div className="min-w-0 grow">{outcomeFilter}</div>}
        </ListFilter>
      ) : undefined}
    />
  )
}
