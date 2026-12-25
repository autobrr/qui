/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"

import { withCurrentInstance } from "@/components/run-history/run-facts"
import { RunSources } from "@/components/run-history/RunSources"
import { Badge } from "@/components/ui/badge"
import { FieldHelp } from "@/components/ui/field-help"
import { useFormatDateValue } from "@/hooks/useCrossSeedSettings"
import type { SearchRunEta } from "@/lib/cross-seed-utils"
import { useIncognito } from "@/lib/incognito"
import type { CrossSeedSearchRun, CrossSeedSearchStatus } from "@/types"

interface LibraryRunStatusProps {
  run: CrossSeedSearchRun
  status: CrossSeedSearchStatus | undefined
  running: boolean
  eta: SearchRunEta | null
}

export function LibraryRunStatus({ run, status, running, eta }: LibraryRunStatusProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const formatDateValue = useFormatDateValue()
  const current = status?.currentTorrent
  const sources = (status?.sources ?? []).map(source => withCurrentInstance(source, current?.instanceId))
  const activeSource = sources.find(source => source.instanceId === current?.instanceId)

  return (
    <div className="rounded-lg border bg-muted/50 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{t("scan.status")}</p>
        <Badge variant={running ? "default" : "secondary"}>{running ? t("scan.runningUpper") : t("scan.idleUpper")}</Badge>
      </div>
      {current && (
        <div className="text-xs">
          <span className="text-muted-foreground">{activeSource ? t("scan.currentlyProcessingOn", { instance: activeSource.instanceName }) : t("scan.currentlyProcessing")}</span>{" "}
          <span className="font-medium">{incognito.torrentName({ hash: current.torrentHash, name: current.torrentName })}</span>
        </div>
      )}
      <div className="grid gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground flex items-center gap-1">
            {t("scan.progress")}
            <FieldHelp>{t("scan.dueCandidatesHelp")}</FieldHelp>
          </span>
          <span className="font-medium">{t("scan.torrentsProgress", { processed: run.processed, total: run.totalTorrents || "?" })}</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground">{t("scan.results")}</span>
          <span className="font-medium">
            {t("scan.resultsDetail", { added: run.torrentsWithCrossSeeds, skipped: run.torrentsSkipped, failed: run.torrentsFailed })}
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground">{t("scan.crossSeedsAdded")}</span>
          <span className="font-medium">{run.crossSeedsAdded}</span>
        </div>
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground">{t("scan.started")}</span>
          <span className="font-medium">{formatDateValue(run.startedAt)}</span>
        </div>
        {eta && (
          <div className="flex items-center gap-4">
            <span className="text-muted-foreground">{t("scan.estCompletion")}</span>
            <span className="font-medium">
              {formatDateValue(eta.eta)}
              <span className="text-xs text-muted-foreground font-normal ml-2">
                {eta.paced
                  ? t("scan.etaPace", { remaining: eta.remaining, seconds: eta.seconds })
                  : t("scan.etaDetail", { remaining: eta.remaining, interval: eta.seconds })}
              </span>
            </span>
          </div>
        )}
      </div>
      {sources.length > 0 && (
        <div className="border-t pt-3 text-xs">
          <RunSources sources={sources} />
        </div>
      )}
    </div>
  )
}
