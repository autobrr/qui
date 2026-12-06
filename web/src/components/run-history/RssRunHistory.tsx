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
import type { CrossSeedRunList, CrossSeedRunListItem } from "@/types"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { RSS_RUN_FILTER_ID, RSS_RUN_FILTERS, rssRunListQuery, runningRunHeadQuery, runResultsQuery } from "./queries"
import { isRunning, rssRunFacts, unfoldedCount, type RunFacts } from "./run-facts"
import { usePendingRssRun } from "./run-now"
import { useRunText } from "./run-text"
import { RunDialog } from "./RunDialog"
import { RunRow } from "./RunRow"

const FILTER_KEY: Record<(typeof RSS_RUN_FILTERS)[number], string> = {
  added: "runHistory.filters.added",
  failed: "runHistory.filters.failed",
}

interface OpenRun {
  facts: RunFacts
  nonce: number
  open: boolean
}

function uniqueRuns(runs: CrossSeedRunListItem[]): CrossSeedRunListItem[] {
  return [...new Map(runs.map(run => [run.id, run])).values()]
}

export function RssRunHistory() {
  const { t } = useTranslation("crossseed")
  const text = useRunText()
  const client = useQueryClient()
  const { formatClockTime, formatDate } = useDateTimeFormatters()
  const touch = useMediaQuery("(hover: none)")
  const [openRun, setOpenRun] = useState<OpenRun>()
  const filter = useListFilter(RSS_RUN_FILTER_ID, RSS_RUN_FILTERS)
  const runs = useInfiniteQuery(rssRunListQuery(filter.value))
  const loaded = runs.data?.pages ?? []
  const runningId = loaded.flatMap(page => page.runs).find(isRunning)?.id
  const head = useQuery(runningRunHeadQuery(filter.value, runningId, loaded.at(0), runs.dataUpdatedAt))
  const liveHead = head.data && head.dataUpdatedAt > runs.dataUpdatedAt ? head.data : undefined
  const pages = liveHead ? [liveHead, ...loaded.slice(1)] : loaded
  const first: CrossSeedRunList | undefined = pages.at(0)
  const facts = uniqueRuns(pages.flatMap(page => page.runs)).map(rssRunFacts)
  const lastRun = first?.summary.lastRun ? rssRunFacts(first.summary.lastRun) : undefined
  const pendingRun = usePendingRssRun()
  const [listedStart, setListedStart] = useState<string>()
  if (pendingRun && pendingRun.startedAt !== listedStart && facts.some(isRunning)) setListedStart(pendingRun.startedAt)
  const startingRun = pendingRun && pendingRun.startedAt !== listedStart && filter.value === LIST_FILTER_ALL ? pendingRun : undefined

  const preload = (run: RunFacts) => {
    if (!run.resultsKept) return
    void client.prefetchInfiniteQuery({
      ...runResultsQuery({ runId: run.id, view: { kind: "unfolded", search: "" }, unfoldedHint: unfoldedCount(run.counts, run.reasonCounts) }),
      staleTime: WARM_STALE_MS,
    })
  }

  const preloadOnTouch = (open: boolean) => {
    if (open && touch && lastRun) preload(lastRun)
  }

  const summary = () => {
    if (lastRun) {
      return (
        <>
          <span className="block truncate tabular-nums sm:inline">{t("runHistory.lastRun", { time: formatClockTime(new Date(lastRun.startedAt)), outcome: text.outcome(lastRun) })}</span>
          <span aria-hidden="true" className="hidden sm:inline"> · </span>
          <span className="block truncate tabular-nums sm:inline">{t("runHistory.addedInWeek", { count: first?.summary.added7Days ?? 0 })}</span>
        </>
      )
    }
    if (first) return t("runHistory.noRuns")
    return runs.isError ? t("runHistory.loadFailed") : undefined
  }

  return (
    <>
      <Disclosure title={t("runHistory.title")} summary={summary()} onOpenChange={preloadOnTouch}>
        {first && first.filterCounts.all > 0 && (
          <ListFilter
            filter={filter}
            label={t("runHistory.filterLabel")}
            allCount={first.filterCounts.all}
            phoneDropdown
            options={RSS_RUN_FILTERS.map(value => ({ value, label: t(FILTER_KEY[value]), count: first.filterCounts[value] }))}
          />
        )}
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
                onPreload={() => preload(run)}
                onOpen={() => setOpenRun(previous => ({ facts: run, nonce: (previous?.nonce ?? 0) + 1, open: true }))}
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
          facts={facts.find(run => run.id === openRun.facts.id) ?? openRun.facts}
          title={t("runHistory.dialog.title", { time: formatDate(new Date(openRun.facts.startedAt)) })}
          open={openRun.open}
          onOpenChange={open => setOpenRun(previous => previous && { ...previous, open })}
        />
      )}
    </>
  )
}
