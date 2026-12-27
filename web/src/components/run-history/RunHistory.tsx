/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Disclosure } from "@/components/cross-seed/Disclosure"
import { ListFilter } from "@/components/kit/ListFilter"
import { ListPlaceholder } from "@/components/kit/Placeholder"
import { LIST_FILTER_ALL, useListFilter } from "@/components/kit/use-list-filter"
import { Button } from "@/components/ui/button"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { WARM_STALE_MS } from "@/lib/query-client"
import type { RunList } from "@/types"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { runListQuery, runningRunHeadQuery, runResultsQuery } from "./queries"
import { isRunning, unfoldedCount, type RunFacts } from "./run-facts"
import { RUN_FILTERS, type RunSource } from "./run-source"
import { useRunText } from "./run-text"
import { RunDialog } from "./RunDialog"
import { RunRow } from "./RunRow"

const FILTER_KEY: Record<(typeof RUN_FILTERS)[number], string> = {
  added: "runHistory.filters.added",
  failed: "runHistory.filters.failed",
}

interface OpenRun {
  facts: RunFacts
  nonce: number
  open: boolean
}

function uniqueRuns(runs: RunFacts[]): RunFacts[] {
  return [...new Map(runs.map(run => [run.id, run])).values()]
}

export interface RunHistoryProps {
  source: RunSource
  title: string
  dialogTitle: (time: string) => string
  pendingRun?: RunFacts
  withScopeFilter?: (outcomeFilter: ReactNode) => ReactNode
  scopeName?: string
  failedLabel?: string
  instancesOf?: (facts: RunFacts) => string | undefined
  shownAs?: (facts: RunFacts) => RunFacts
}

export function RunHistory({ source, title, dialogTitle, pendingRun, withScopeFilter, scopeName, failedLabel, instancesOf, shownAs = facts => facts }: RunHistoryProps) {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const client = useQueryClient()
  const { formatClockTime, formatDate } = useDateTimeFormatters()
  const touch = useMediaQuery("(hover: none)")
  const [openRun, setOpenRun] = useState<OpenRun>()
  const filter = useListFilter(source.filterId, RUN_FILTERS)
  const runs = useInfiniteQuery(runListQuery(source, filter.value))
  const pages = runs.data?.pages ?? []
  const first: RunList<RunFacts> | undefined = pages.at(0)
  const runningId = runs.isPlaceholderData ? undefined : [first?.summary.lastRun, ...pages.flatMap(page => page.runs)].find(run => run && isRunning(run))?.id
  useQuery(runningRunHeadQuery(client, source, filter.value, runningId))
  const facts = uniqueRuns(pages.flatMap(page => page.runs)).map(shownAs)
  const lastRun = first?.summary.lastRun ? shownAs(first.summary.lastRun) : undefined
  const [listed, setListed] = useState({ source, scopeName })
  if (listed.source !== source && !runs.isPlaceholderData) setListed({ source, scopeName })
  const fromOtherSource = listed.source !== source && runs.isPlaceholderData
  const [listedStart, setListedStart] = useState<string>()
  if (pendingRun && pendingRun.startedAt !== listedStart && facts.some(isRunning)) setListedStart(pendingRun.startedAt)
  const startingRun = pendingRun && pendingRun.startedAt !== listedStart && filter.value === LIST_FILTER_ALL ? pendingRun : undefined

  const preload = (run: RunFacts) => {
    if (!run.resultsKept) return
    void client.prefetchInfiniteQuery({
      ...runResultsQuery({ source, runId: run.id, instanceId: run.resultsInstanceId, live: isRunning(run), view: { kind: "unfolded", search: "" }, unfoldedHint: unfoldedCount(run.counts, run.reasonCounts) }),
      staleTime: WARM_STALE_MS,
    })
  }

  const preloadOnTouch = (open: boolean) => {
    if (open && touch && lastRun && !fromOtherSource) preload(lastRun)
  }

  const listedScope = fromOtherSource ? listed.scopeName : scopeName
  const scoped = (text: string) => listedScope ? `${listedScope} · ${text}` : text
  const summary = () => {
    if (lastRun) {
      return (
        <>
          <span className="block tabular-nums sm:inline">{scoped(t("runHistory.lastRun", { time: formatClockTime(new Date(lastRun.startedAt)), outcome: text.outcome(lastRun) }))}</span>
          <span aria-hidden="true" className="hidden sm:inline"> · </span>
          <span className="block truncate tabular-nums sm:inline">{t("runHistory.addedInWeek", { count: first?.summary.added7Days ?? 0 })}</span>
        </>
      )
    }
    if (first) return scoped(t("runHistory.noRuns"))
    return runs.isError ? t("runHistory.loadFailed") : undefined
  }

  const outcomeFilter = first && first.filterCounts.all > 0 && (
    <ListFilter
      filter={filter}
      label={t("runHistory.filterLabel")}
      allCount={first.filterCounts.all}
      phoneDropdown
      options={RUN_FILTERS.map(value => ({ value, label: value === "failed" && failedLabel ? failedLabel : t(FILTER_KEY[value]), count: first.filterCounts[value] }))}
    />
  )

  return (
    <>
      <Disclosure title={title} summary={summary()} onOpenChange={preloadOnTouch}>
        {withScopeFilter ? withScopeFilter(outcomeFilter) : outcomeFilter}
        {runs.isError && !first ? (
          <div role="alert" className="flex items-center justify-center gap-3 py-2 text-sm text-muted-foreground">
            <span>{t("runHistory.loadFailed")}</span>
            <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={() => void runs.refetch()}>{t("runResult.retry")}</Button>
          </div>
        ) : facts.length > 0 || startingRun ? (
          <ul className="@container -mx-2 divide-y divide-border/40">
            {startingRun && <RunRow key="starting" facts={startingRun} />}
            {facts.map(run => (
              <RunRow
                key={run.id}
                facts={run}
                instances={instancesOf?.(run)}
                onPreload={fromOtherSource ? undefined : () => preload(run)}
                onOpen={fromOtherSource ? undefined : () => setOpenRun(previous => ({ facts: run, nonce: (previous?.nonce ?? 0) + 1, open: true }))}
              />
            ))}
          </ul>
        ) : runs.isPending ? (
          <ListPlaceholder />
        ) : first && (
          <p className="py-2 text-center text-xs text-muted-foreground">
            {first.filterCounts.all > 0 ? t("runHistory.noRunsInFilter") : t("runHistory.noRuns")}
          </p>
        )}
        {runs.hasNextPage && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Button variant="secondary" size="sm" className="max-sm:min-h-11" pending={runs.isFetchingNextPage} onClick={() => void runs.fetchNextPage()}>
              {t("runHistory.showOlder")}
            </Button>
            {runs.isFetchNextPageError && <span role="alert" className="text-xs text-muted-foreground">{t("runHistory.loadFailed")}</span>}
          </div>
        )}
      </Disclosure>
      {openRun && (
        <RunDialog
          key={openRun.nonce}
          source={source}
          facts={facts.find(run => run.id === openRun.facts.id) ?? openRun.facts}
          title={dialogTitle(formatDate(new Date(openRun.facts.startedAt)))}
          instances={instancesOf?.(openRun.facts)}
          open={openRun.open}
          onOpenChange={open => setOpenRun(previous => previous && { ...previous, open })}
        />
      )}
    </>
  )
}
