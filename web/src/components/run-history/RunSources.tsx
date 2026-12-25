/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIncognito } from "@/lib/incognito"
import { cn } from "@/lib/utils"
import type { CrossSeedSearchSource } from "@/types"
import { Fragment } from "react"
import { useTranslation } from "react-i18next"

import { SOURCE_STATE_KEY, SOURCE_STATE_TONE } from "./run-text"

export function RunSources({ sources }: { sources: readonly CrossSeedSearchSource[] }) {
  const { t } = useTranslation("crossseed")
  return (
    <ul aria-label={t("runHistory.source.listLabel")} className="space-y-1">
      {sources.map(source => (
        <li key={source.instanceId} className="[overflow-wrap:anywhere]">
          <span className="font-medium text-foreground">{source.instanceName}</span>
          <span aria-hidden="true" className="text-muted-foreground"> · </span>
          <span className={SOURCE_STATE_TONE[source.state]}>{t(SOURCE_STATE_KEY[source.state])}</span>
          <SourceCounts source={source} />
          <SourceOutage source={source} alreadyNamed={source.unavailableInstanceId === source.instanceId} className="pl-3" />
        </li>
      ))}
    </ul>
  )
}

function SourceCounts({ source }: { source: CrossSeedSearchSource }) {
  const { t } = useTranslation("crossseed")
  const counts = [
    source.crossSeedsAdded > 0 && t("runHistory.outcome.added", { count: source.crossSeedsAdded }),
    source.torrentsFailed > 0 && t("runHistory.outcome.failedCount", { count: source.torrentsFailed }),
    source.torrentsSkipped > 0 && t("runHistory.dialog.skipped", { count: source.torrentsSkipped }),
    source.totalTorrents > 0 && t("runHistory.searched", { count: source.totalTorrents, searched: source.processed }),
    source.waitingTorrents > 0 && t("runHistory.source.waiting", { count: source.waitingTorrents }),
  ].filter(text => text !== false)
  return counts.map(text => (
    <Fragment key={text}>
      <span aria-hidden="true" className="text-muted-foreground"> · </span>
      <span className="inline-block tabular-nums text-muted-foreground">{text}</span>
    </Fragment>
  ))
}

export function SourceOutage({ source, alreadyNamed, className }: { source: CrossSeedSearchSource; alreadyNamed?: boolean; className?: string }) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  if (!source.unavailableInstanceName || (source.state !== "unavailable" && source.state !== "interrupted")) return null
  const cause = incognito.reason(source.unavailableCause ?? "")
  return (
    <span className={cn("block text-warning [overflow-wrap:anywhere]", className)}>
      {alreadyNamed ? cause : t("runHistory.source.outage", { instance: source.unavailableInstanceName, cause })}
    </span>
  )
}
