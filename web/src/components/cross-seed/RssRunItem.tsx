/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { TruncatedText } from "@/components/ui/truncated-text"
import { groupRunResults, runResultBadgeVariant, runResultClassKey, runResultReasonKey } from "@/components/cross-seed/run-result"
import { crossSeedRouteText } from "@/lib/cross-seed-utils"
import { useIncognito } from "@/lib/incognito"
import type { CrossSeedRun, CrossSeedRunResult } from "@/types"
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Loader2, XCircle } from "lucide-react"
import { useTranslation } from "react-i18next"

interface RSSRunItemProps {
  run: CrossSeedRun
  formatDateValue: (date: string | undefined) => string
}

export function RSSRunItem({ run, formatDateValue }: RSSRunItemProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const instanceLabel = (result: CrossSeedRunResult) => result.crossSeedInstanceName ? crossSeedRouteText(t, result.instanceName, result.crossSeedInstanceName, result.class === "added") : result.instanceName
  const instanceBadgeSize = (result: CrossSeedRunResult) => result.crossSeedInstanceName ? "shrink min-w-0 max-w-64" : "shrink-0 w-20"
  const groups = groupRunResults(run.results ?? [])
  const hasResults = groups.length > 0

  return (
    <Collapsible>
      <CollapsibleTrigger asChild disabled={!hasResults}>
        <div className={`flex items-center justify-between gap-2 p-2 rounded bg-muted/30 text-sm ${hasResults ? "hover:bg-muted/50 cursor-pointer" : ""}`}>
          <div className="flex items-center gap-2 min-w-0">
            {run.status === "success" && <CheckCircle2 className="h-3 w-3 text-primary shrink-0" />}
            {run.status === "running" && <Loader2 className="h-3 w-3 animate-spin text-info shrink-0" />}
            {run.status === "failed" && <XCircle className="h-3 w-3 text-destructive shrink-0" />}
            {run.status === "partial" && <AlertTriangle className="h-3 w-3 text-warning shrink-0" />}
            {run.status === "pending" && <Clock className="h-3 w-3 text-muted-foreground shrink-0" />}
            <span className="text-xs text-muted-foreground">{t("automation.items", { count: run.totalFeedItems })}</span>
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
            {hasResults && <ChevronDown className="h-3 w-3 text-muted-foreground" />}
          </div>
        </div>
      </CollapsibleTrigger>
      {hasResults && (
        <CollapsibleContent>
          <div className="@container pl-5 pr-2 py-2 space-y-2 border-l-2 border-muted ml-1.5 mt-1 max-h-48 overflow-y-auto">
            {groups.map(group => (
              <section key={group.resultClass} className="space-y-1 border-t border-border/50 pt-2">
                <h4 className="text-10 text-muted-foreground font-medium">{t("runResult.group", { name: t(runResultClassKey(group.resultClass)) })}</h4>
                {group.results.map((result, i) => {
                  const label = instanceLabel(result)
                  const variant = runResultBadgeVariant(result.class)
                  return (
                    <div key={`${group.resultClass}-${result.instanceId}-${i}`} className="flex flex-wrap items-start gap-x-2 gap-y-1 text-xs">
                      <div className="flex min-w-0 gap-2 @lg:min-w-46">
                        {label && (
                          <Badge variant={variant} size="sm" className={`${instanceBadgeSize(result)} justify-center`}><TruncatedText>{label}</TruncatedText></Badge>
                        )}
                        {result.indexerName && (
                          <Badge variant="secondary" size="sm" className="shrink-0 w-24 justify-center"><TruncatedText>{incognito.tracker(result.indexerName)}</TruncatedText></Badge>
                        )}
                      </div>
                      <div className="flex min-w-0 grow basis-full flex-col gap-0.5 @lg:basis-48">
                        {result.title && (
                          <TruncatedText className="min-w-0 text-muted-foreground">{incognito.torrentName({ hash: "", name: result.title })}</TruncatedText>
                        )}
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-10 text-muted-foreground">
                          <span className="[overflow-wrap:anywhere]">{t(runResultReasonKey(result))}</span>
                          {result.matchedTorrentName && (
                            <TruncatedText className="min-w-0 max-w-full">
                              {t("runResult.matches", { name: incognito.torrentName({ hash: result.matchedTorrentHash ?? "", name: result.matchedTorrentName }) })}
                            </TruncatedText>
                          )}
                        </div>
                        {result.message && result.class !== "added" && result.class !== "exists" && (
                          <span className="text-10 text-muted-foreground/70 [overflow-wrap:anywhere]">{incognito.reason(result.message)}</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </section>
            ))}
          </div>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}
