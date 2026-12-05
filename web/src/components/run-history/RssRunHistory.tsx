/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ListFilter } from "@/components/kit/ListFilter"
import { useListFilter } from "@/components/kit/use-list-filter"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { WARM_STALE_MS } from "@/lib/query-client"
import { cn } from "@/lib/utils"
import type { CrossSeedRunList, CrossSeedRunListItem } from "@/types"
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDown, History } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { RSS_RUN_FILTER_ID, RSS_RUN_FILTERS, rssRunListQuery, runResultsQuery } from "./queries"
import { rssRunFacts, unfoldedCount, type RunFacts } from "./run-facts"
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
  const [sectionOpen, setSectionOpen] = useState(false)
  const [openRun, setOpenRun] = useState<OpenRun>()
  const filter = useListFilter(RSS_RUN_FILTER_ID, RSS_RUN_FILTERS)
  const runs = useInfiniteQuery(rssRunListQuery(filter.value))
  const pages = runs.data?.pages ?? []
  const first: CrossSeedRunList | undefined = pages.at(0)
  const facts = uniqueRuns(pages.flatMap(page => page.runs)).map(rssRunFacts)
  const lastRun = first?.summary.lastRun ? rssRunFacts(first.summary.lastRun) : undefined

  const preload = (run: RunFacts) => {
    if (!run.resultsKept) return
    void client.prefetchInfiniteQuery({
      ...runResultsQuery({ runId: run.id, view: { kind: "unfolded", search: "" }, unfoldedHint: unfoldedCount(run.counts, run.reasonCounts) }),
      staleTime: WARM_STALE_MS,
    })
  }

  const toggleSection = (open: boolean) => {
    setSectionOpen(open)
    if (open && touch && lastRun) preload(lastRun)
  }

  const summary = lastRun
    ? [t("runHistory.lastRun", { time: formatClockTime(new Date(lastRun.startedAt)), outcome: text.outcome(lastRun) }), t("runHistory.addedInWeek", { count: first?.summary.added7Days ?? 0 })].join(" · ")
    : t("runHistory.noRuns")

  return (
    <Collapsible open={sectionOpen} onOpenChange={toggleSection}>
      <div className="rounded-xl border bg-card text-card-foreground shadow-sm">
        <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-4 text-left transition-colors hover:cursor-pointer hover:bg-muted/50">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <History className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-sm font-medium">{t("runHistory.title")}</span>
            <span className="min-w-0 text-xs tabular-nums text-muted-foreground">{summary}</span>
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", sectionOpen && "rotate-180")} />
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="space-y-3 px-4 pb-4">
            {first && first.filterCounts.all > 0 && (
              <ListFilter
                filter={filter}
                label={t("runHistory.filterLabel")}
                allCount={first.filterCounts.all}
                options={RSS_RUN_FILTERS.map(value => ({ value, label: t(FILTER_KEY[value]), count: first.filterCounts[value] }))}
              />
            )}
            {runs.isError && !first ? (
              <div role="alert" className="flex items-center justify-center gap-3 py-2 text-sm text-muted-foreground">
                <span>{t("runHistory.loadFailed")}</span>
                <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={() => void runs.refetch()}>{t("runResult.retry")}</Button>
              </div>
            ) : facts.length > 0 ? (
              <ul className="@container -mx-1 divide-y divide-border/40">
                {facts.map(run => (
                  <RunRow
                    key={run.id}
                    facts={run}
                    onPreload={() => preload(run)}
                    onOpen={() => setOpenRun(previous => ({ facts: run, nonce: (previous?.nonce ?? 0) + 1, open: true }))}
                  />
                ))}
              </ul>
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
          </div>
        </CollapsibleContent>
      </div>
      {openRun && (
        <RunDialog
          key={openRun.nonce}
          facts={facts.find(run => run.id === openRun.facts.id) ?? openRun.facts}
          title={t("runHistory.dialog.title", { time: formatDate(new Date(openRun.facts.startedAt)) })}
          open={openRun.open}
          onOpenChange={open => setOpenRun(previous => previous && { ...previous, open })}
        />
      )}
    </Collapsible>
  )
}
