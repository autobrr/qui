/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { runResultClassKey, runResultReasonKey } from "@/components/cross-seed/run-result"
import { ListFilter } from "@/components/kit/ListFilter"
import { ResponsiveDialog } from "@/components/kit/ResponsiveDialog"
import { LIST_FILTER_ALL, useLocalListFilter } from "@/components/kit/use-list-filter"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDebounce } from "@/hooks/useDebounce"
import { useIncognito } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { CrossSeedResultClass, CrossSeedResultClassCounts, CrossSeedResultReasonCounts, CrossSeedRunResultsPage } from "@/types"
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type UseInfiniteQueryResult } from "@tanstack/react-query"
import { ChevronRight, X } from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { newResultCount, newResultsQuery, runResultsQuery, showNewResults, shownResults, type ResultView } from "./queries"
import { LibraryRunHead } from "./LibraryRunHead"
import { ResultLine, ResultPlaceholder } from "./ResultLine"
import { foldedCount, foldedReasons, isRunning, runErrorBesideOutages, shownResultClasses, unfoldedCount, wouldAddCount, type RunFacts } from "./run-facts"
import type { RunKind, RunSource } from "./run-source"
import { useCountFormat, useRunText } from "./run-text"
import { RunOutcome } from "./RunOutcome"

const SEARCH_PAUSE_MS = 300
const PLACEHOLDER_LINES = 6

interface RunDialogProps {
  source: RunSource
  facts: RunFacts
  title: string
  instances?: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface Counts {
  page?: CrossSeedRunResultsPage
  classes: CrossSeedResultClassCounts
  reasons: CrossSeedResultReasonCounts
}

export function RunDialog({ source, facts, title, instances, open, onOpenChange }: RunDialogProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const text = useRunText()
  const [reason, setReason] = useState<string>()
  const filter = useLocalListFilter<CrossSeedResultClass>({ onPick: () => setReason(undefined) })
  const [search, setSearch] = useState("")
  const query = useDebounce(search.trim(), SEARCH_PAUSE_MS)
  const view: ResultView = filter.value === LIST_FILTER_ALL
    ? { kind: "unfolded", search: query }
    : { kind: "class", resultClass: filter.value, reason, search: query }
  const unfoldedHint = unfoldedCount(facts.counts, facts.reasonCounts)
  const [watching] = useState(() => isRunning(facts))
  const request = { source, runId: facts.id, instanceId: facts.resultsInstanceId, live: watching, view }
  const results = useInfiniteQuery({ ...runResultsQuery({ ...request, unfoldedHint }), enabled: open && facts.resultsKept })

  const client = useQueryClient()
  const listTop = useRef<HTMLDivElement>(null)
  const shown = results.isPlaceholderData ? undefined : results.data?.pages[0]
  const live = useQuery({ ...newResultsQuery(request, shown), enabled: open && watching && shown !== undefined })
  const newCount = watching && shown && live.data ? newResultCount(view, shown.upTo, live.data) : 0
  const showNew = () => {
    listTop.current?.scrollIntoView({ block: "nearest" })
    void showNewResults(client, request)
  }

  const latest = live.data ?? shown
  const [counts, setCounts] = useState<Counts>({ classes: facts.counts, reasons: facts.reasonCounts })
  if (latest && latest !== counts.page) {
    setCounts({ page: latest, classes: latest.classCounts, reasons: latest.reasonCounts })
  }

  const showSkipped = (picked?: string) => {
    filter.set("skipped")
    setReason(picked)
  }

  const error = runErrorBesideOutages(facts)
  const checked = text.checked(facts)
  const partial = facts.library !== undefined && facts.status === "partial"
  const head = (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{text.trigger(facts)}</span>
        {instances && facts.library?.sources.length === 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="[overflow-wrap:anywhere]">{instances}</span>
          </>
        )}
        {facts.dryRun && <Badge variant="outline" size="sm">{t("runHistory.dryRun")}</Badge>}
        <span aria-hidden="true">·</span>
        <RunOutcome facts={facts} />
        {checked && (
          <>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{checked}</span>
          </>
        )}
      </span>
      {error && (
        <span className={cn("[overflow-wrap:anywhere]", partial ? "text-warning" : "text-destructive")}>
          {t(partial ? "runHistory.dialog.warning" : "automation.runError", { message: incognito.reason(error) })}
        </span>
      )}
      {facts.library && <LibraryRunHead details={facts.library} />}
    </span>
  )

  const options = shownResultClasses(counts.classes, filter.value).map(resultClass => ({
    value: resultClass,
    label: t(runResultClassKey(resultClass)),
    count: counts.classes[resultClass],
  }))

  const pinned = facts.resultsKept && (
    <>
      <ListFilter filter={filter} label={t("runHistory.dialog.filterLabel")} options={options} phoneDropdown>
        <Input
          type="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder={t("runHistory.dialog.search")}
          aria-label={t("runHistory.dialog.search")}
          className="min-w-0 flex-1 max-sm:min-h-11"
        />
        {reason && (
          <Button variant="secondary" size="sm" className="max-sm:min-h-11" onClick={() => setReason(undefined)} aria-label={t("runHistory.dialog.showAllSkipped")}>
            {t(runResultReasonKey({ class: "skipped", reason }))}
            <X />
          </Button>
        )}
      </ListFilter>
      {watching && <NewResultsBar count={newCount} pending={results.isRefetching} onShow={showNew} />}
    </>
  )

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      kind="form"
      size="wide"
      title={title}
      description={head}
      pinned={pinned}
    >
      <div ref={listTop} />
      {facts.resultsKept ? (
        <ResultList
          kind={source.kind}
          namesInstance={(facts.library?.sources.length ?? 0) > 0}
          view={view}
          results={results}
          counts={counts}
          placeholderLines={Math.min(PLACEHOLDER_LINES, view.kind === "unfolded" ? unfoldedHint : counts.classes[view.resultClass])}
          onShowSkipped={showSkipped}
        />
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("runResult.notKept")}</p>
      )}
    </ResponsiveDialog>
  )
}

interface ResultListProps {
  kind: RunKind
  namesInstance: boolean
  view: ResultView
  results: UseInfiniteQueryResult<InfiniteData<CrossSeedRunResultsPage>>
  counts: Counts
  placeholderLines: number
  onShowSkipped: (reason?: string) => void
}

function ResultList({ kind, namesInstance, view, results, counts, placeholderLines, onShowSkipped }: ResultListProps) {
  const { t } = useTranslation("crossseed")
  const pages = results.data?.pages ?? []
  const first = pages.at(0)
  const shown = shownResults(view, pages)
  const folded = view.kind === "unfolded" ? foldedCount(counts.classes, counts.reasons) : 0
  const total = view.kind === "unfolded" ? unfoldedCount(counts.classes, counts.reasons) : first?.total ?? 0
  const wouldAddPruned = view.kind === "unfolded" && first !== undefined && !first.skippedKept && wouldAddCount(counts.reasons) > 0

  const body = () => {
    if (!first) {
      if (results.isError) return <LoadFailed onRetry={() => void results.refetch()} />
      return placeholderLines > 0 && <ResultPlaceholder lines={placeholderLines} />
    }
    if (view.kind === "class" && view.resultClass === "skipped" && !first.skippedKept) {
      return <p className="py-6 text-center text-sm text-muted-foreground">{t("runResult.skippedNotKept")}</p>
    }
    if (shown.length === 0) {
      return folded === 0 && !wouldAddPruned && (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {view.search ? t("runHistory.dialog.noMatches") : t("runHistory.dialog.empty")}
        </p>
      )
    }
    return (
      <>
        <ul className="-mx-2 divide-y divide-border/40">
          {shown.map(result => <ResultLine key={result.seq} kind={kind} result={result} namesInstance={namesInstance} />)}
        </ul>
        {results.hasNextPage && (
          <div className="flex flex-wrap items-center gap-3 py-3 text-xs text-muted-foreground">
            <span className="tabular-nums">{t("runHistory.dialog.showing", { shown: shown.length, total })}</span>
            <Button variant="secondary" size="sm" className="max-sm:min-h-11" pending={results.isFetchingNextPage} onClick={() => void results.fetchNextPage()}>
              {t("runResult.showMore")}
            </Button>
            {results.isFetchNextPageError && <span role="alert">{t("runResult.loadFailed")}</span>}
          </div>
        )}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-2 pb-2">
      {first && results.isError && !results.isFetchNextPageError && <LoadFailed onRetry={() => void results.refetch()} />}
      {body()}
      {wouldAddPruned && <p className="py-2 text-center text-sm text-muted-foreground">{t("runResult.skippedNotKept")}</p>}
      {folded > 0 && <FoldedLine count={folded} reasons={counts.reasons} onShow={onShowSkipped} />}
    </div>
  )
}

function NewResultsBar({ count, pending, onShow }: { count: number; pending: boolean; onShow: () => void }) {
  const { t } = useTranslation("crossseed")
  return (
    <div role="status" className="flex h-9 items-center pt-1 text-sm text-muted-foreground max-sm:h-12">
      {count > 0 && (
        <>
          <span className="tabular-nums">{t("runHistory.dialog.newResults", { count })}</span>
          <span aria-hidden="true" className="pl-3">·</span>
          <Button variant="link" size="sm" className="max-sm:min-h-11" pending={pending} onClick={onShow}>
            {t("runHistory.dialog.showNew")}
          </Button>
        </>
      )}
    </div>
  )
}

function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation("crossseed")
  return (
    <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-6 text-sm text-muted-foreground">
      <span>{t("runResult.loadFailed")}</span>
      <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={onRetry}>{t("runResult.retry")}</Button>
    </div>
  )
}

function FoldedLine({ count, reasons, onShow }: { count: number; reasons: CrossSeedResultReasonCounts; onShow: (reason?: string) => void }) {
  const { t } = useTranslation("crossseed")
  const format = useCountFormat()
  const shownReasons = foldedReasons(reasons)
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-md bg-muted/40 p-1">
      <Button variant="ghost" size="sm" className="max-sm:min-h-11" onClick={() => onShow()}>
        <ChevronRight />
        <span className="tabular-nums">{t("runHistory.dialog.skipped", { count })}</span>
      </Button>
      {shownReasons.map(({ reason, count: reasonCount }) => (
        <Button key={reason} variant="ghost" size="sm" className="max-sm:min-h-11" onClick={() => onShow(reason)}>
          <span className="text-muted-foreground">{t(runResultReasonKey({ class: "skipped", reason }))}</span>
          {shownReasons.length > 1 && <span className="tabular-nums">{format.format(reasonCount)}</span>}
        </Button>
      ))}
    </div>
  )
}

