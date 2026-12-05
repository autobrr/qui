/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { TruncatedText } from "@/components/ui/truncated-text"
import { groupRunResults, runHasResults, runResultClassKey, runResultReasonKey, runResultShowsDetail, runResultShowsInstance } from "@/components/cross-seed/run-result"
import { crossSeedRunResultsQuery } from "@/hooks/useCrossSeedSettings"
import { crossSeedRouteText } from "@/lib/cross-seed-utils"
import { useIncognito } from "@/lib/incognito"
import { cn, formatCount } from "@/lib/utils"
import type { CrossSeedResultClass, CrossSeedRunListItem, CrossSeedRunResult } from "@/types"
import { useInfiniteQuery } from "@tanstack/react-query"
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Loader2, XCircle } from "lucide-react"
import { useState } from "react"
import { useTranslation } from "react-i18next"

interface RSSRunItemProps {
  run: CrossSeedRunListItem
  formatDateValue: (date: string | undefined) => string
}

const CLASS_DOT: Record<CrossSeedResultClass, string> = {
  failed: "bg-destructive",
  stranded: "bg-warning",
  added: "bg-success",
  exists: "bg-muted-foreground/60",
  skipped: "bg-muted-foreground/45",
}

const CLASS_HEADING: Record<CrossSeedResultClass, string> = {
  failed: "text-foreground",
  stranded: "text-foreground",
  added: "text-foreground",
  exists: "text-muted-foreground",
  skipped: "text-muted-foreground",
}

const REASON_TONE: Record<CrossSeedResultClass, string> = {
  failed: "font-medium text-destructive",
  stranded: "font-medium text-warning",
  added: "font-medium text-success",
  exists: "text-muted-foreground",
  skipped: "text-muted-foreground",
}

export function RSSRunItem({ run, formatDateValue }: RSSRunItemProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const [open, setOpen] = useState(false)
  const hasResults = runHasResults(run)

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild disabled={!hasResults}>
        <div className={`flex items-center justify-between gap-2 p-2 rounded bg-muted/30 text-sm ${hasResults ? "hover:bg-muted/50 cursor-pointer" : ""}`}>
          <div className="flex items-center gap-2 min-w-0">
            {run.status === "success" && <CheckCircle2 className="h-3 w-3 text-primary shrink-0" />}
            {run.status === "running" && <Loader2 className="h-3 w-3 animate-spin text-info shrink-0" />}
            {run.status === "failed" && <XCircle className="h-3 w-3 text-destructive shrink-0" />}
            {run.status === "partial" && <AlertTriangle className="h-3 w-3 text-warning shrink-0" />}
            {run.status === "pending" && <Clock className="h-3 w-3 text-muted-foreground shrink-0" />}
            <span className="text-xs text-muted-foreground">{t("automation.items", { count: run.totalFeedItems, total: formatCount(run.totalFeedItems) })}</span>
            {run.errorMessage && (
              <TruncatedText className="min-w-0 text-xs text-muted-foreground">
                {t("automation.runError", { message: incognito.reason(run.errorMessage) })}
              </TruncatedText>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge variant="secondary">{t("scan.crossSeedsAddedBadge", { count: run.crossSeedsAdded })}</Badge>
            {run.candidatesFailed > 0 && (
              <Badge variant="destructive">{t("automation.failedCount", { count: run.candidatesFailed })}</Badge>
            )}
            <span className="text-xs text-muted-foreground">{formatDateValue(run.startedAt)}</span>
            {hasResults && <ChevronDown className={cn("h-3 w-3 text-muted-foreground transition-transform", open && "rotate-180")} />}
          </div>
        </div>
      </CollapsibleTrigger>
      {hasResults && (
        <CollapsibleContent>
          <div className="@container ml-0.5 mt-1.5 max-h-80 space-y-3 overflow-y-auto border-l-2 border-border/60 py-1 pl-2.5 pr-0 sm:ml-1.5 sm:pl-4 sm:pr-1">
            {run.resultsKept ? (
              open && <RunResultList runId={run.id} />
            ) : (
              <p className="text-xs text-muted-foreground">{t("runResult.notKept")}</p>
            )}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}

function RunResultList({ runId }: { runId: number }) {
  const { t } = useTranslation("crossseed")
  const results = useInfiniteQuery(crossSeedRunResultsQuery(runId))
  const pages = results.data?.pages ?? []
  const loaded = pages.flatMap(page => page.results)
  const groups = groupRunResults(loaded)
  const skippedPruned = pages.length > 0 && !pages[0].skippedKept

  if (results.isPending) {
    return <Loader2 aria-label={t("runResult.loading")} className="h-3 w-3 animate-spin text-muted-foreground" />
  }
  if (results.isError && pages.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{t("runResult.loadFailed")}</span>
        <Button variant="ghost" size="sm" onClick={() => void results.refetch()}>{t("runResult.retry")}</Button>
      </div>
    )
  }

  return (
    <>
      {groups.map(group => (
        <section key={group.resultClass} className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", CLASS_DOT[group.resultClass])} />
            <h4 className={cn("text-xs font-medium", CLASS_HEADING[group.resultClass])}>
              {t(runResultClassKey(group.resultClass))}
            </h4>
          </div>
          <ul className="divide-y divide-border/40">
            {group.results.map(result => (
              <RunResultRow key={result.seq} result={result} />
            ))}
          </ul>
        </section>
      ))}
      {skippedPruned && (
        <p className="text-xs text-muted-foreground">{t("runResult.skippedNotKept")}</p>
      )}
      {results.hasNextPage && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span>{t("runResult.showing", { shown: formatCount(loaded.length), total: formatCount(pages[0].total) })}</span>
          <Button
            variant="secondary"
            size="xs"
            pending={results.isFetchingNextPage}
            onClick={() => void results.fetchNextPage()}
          >
            {t("runResult.showMore")}
          </Button>
          {results.isFetchNextPageError && <span role="alert">{t("runResult.loadFailed")}</span>}
        </div>
      )}
    </>
  )
}

function RunResultRow({ result }: { result: CrossSeedRunResult }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const releaseTitle = result.title ? incognito.torrentName({ hash: "", name: result.title }) : ""
  const matchedTorrent = result.torrentName
    ? incognito.torrentName({ hash: result.torrentHash ?? "", name: result.torrentName })
    : ""
  const leadTitle = releaseTitle || matchedTorrent
  const showMatchLine = Boolean(releaseTitle && matchedTorrent)
  const indexerName = result.indexerName ? incognito.tracker(result.indexerName) : ""
  const showInstance = runResultShowsInstance(result.class)
  const routeText = showInstance && result.crossSeedInstanceName
    ? crossSeedRouteText(t, result.instanceName ?? "", result.crossSeedInstanceName, result.class === "added")
    : ""
  const instanceName = showInstance && !routeText ? result.instanceName ?? "" : ""
  const detailText = result.detail && runResultShowsDetail(result.class)
    ? incognito.reason(result.detail)
    : ""
  const hasSecondaryLine = showMatchLine || Boolean(routeText || instanceName)

  return (
    <li className="space-y-1 py-2 first:pt-1 last:pb-1">
      <p className="text-xs leading-relaxed [overflow-wrap:anywhere]">
        {leadTitle && (
          <span className="mr-2 font-medium text-foreground">
            {leadTitle}
          </span>
        )}
        {indexerName && (
          <span className="mr-2 inline-flex max-w-full items-baseline gap-1 rounded bg-muted/60 px-1.5 py-px align-baseline text-xs leading-snug text-muted-foreground">
            <span className="shrink-0 text-muted-foreground/75">{t("runResult.indexerLabel")}</span>
            <span className="font-medium text-foreground/85">{indexerName}</span>
          </span>
        )}
        <span className={cn("text-xs", REASON_TONE[result.class])}>
          {t(runResultReasonKey(result))}
        </span>
      </p>
      {hasSecondaryLine && (
        <div className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere] @xs:flex @xs:items-baseline @xs:gap-2">
          {showMatchLine && (
            <TruncatedText wrap className={cn("min-w-0 @xs:truncate", Boolean(routeText || instanceName) && "mr-2 @xs:mr-0")}>
              {t("runResult.matches", { name: matchedTorrent })}
            </TruncatedText>
          )}
          {routeText && (
            <span className="inline-flex max-w-full shrink-0 items-baseline rounded border border-border/70 px-1.5 py-px align-baseline text-xs leading-snug text-foreground/85">
              {routeText}
            </span>
          )}
          {instanceName && (
            <span className="inline-flex max-w-full shrink-0 items-baseline gap-1 rounded border border-border/70 px-1.5 py-px align-baseline text-xs leading-snug text-muted-foreground">
              <span className="shrink-0 text-muted-foreground/75">{t("runResult.instanceLabel")}</span>
              <span className="font-medium text-foreground/85">{instanceName}</span>
            </span>
          )}
        </div>
      )}
      {detailText && (
        <p className="text-xs leading-snug text-muted-foreground/75 [overflow-wrap:anywhere]">
          {detailText}
        </p>
      )}
    </li>
  )
}
