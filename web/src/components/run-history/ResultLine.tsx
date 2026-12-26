/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { runResultReasonKey, runResultShowsDetail, runResultShowsInstance } from "@/components/cross-seed/run-result"
import { Skeleton } from "@/components/ui/skeleton"
import { crossSeedSearchDetail } from "@/lib/cross-seed-detail"
import { crossSeedRouteText } from "@/lib/cross-seed-utils"
import { useIncognito } from "@/lib/incognito"
import { cn, formatBytes } from "@/lib/utils"
import type { CrossSeedResultClass, CrossSeedRunResult, CrossSeedRecheck } from "@/types"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import type { RunKind } from "./run-source"

const LOCAL_TEXT: Record<RunKind, { line: string; label: string }> = {
  rss: { line: "runResult.matches", label: "runHistory.detail.matches" },
  library: { line: "runResult.for", label: "runHistory.detail.for" },
}

const REASON_TONE: Record<CrossSeedResultClass, string> = {
  failed: "font-medium text-destructive",
  stranded: "font-medium text-warning",
  added: "font-medium text-success",
  exists: "text-muted-foreground",
  skipped: "text-muted-foreground",
}

const RECHECK: Record<CrossSeedRecheck, { key: string; tone: string }> = {
  checking: { key: "runResult.recheck.checking", tone: "text-info" },
  seeding: { key: "runResult.recheck.seeding", tone: "text-success" },
  resumed: { key: "runResult.recheck.resumed", tone: "text-info" },
  incomplete: { key: "runResult.recheck.incomplete", tone: "text-warning" },
  over_budget: { key: "runResult.recheck.overBudget", tone: "text-warning" },
  mismatch: { key: "runResult.recheck.mismatch", tone: "text-warning" },
  auto_resume_disabled: { key: "runResult.recheck.autoResumeDisabled", tone: "text-muted-foreground" },
  unavailable: { key: "runResult.recheck.unavailable", tone: "text-muted-foreground" },
}

interface ResultLineProps {
  kind: RunKind
  result: CrossSeedRunResult
  namesInstance?: boolean
}

export function ResultLine({ kind, result, namesInstance = false }: ResultLineProps) {
  const { t } = useTranslation("crossseed")
  const incognito = useIncognito()
  const [open, setOpen] = useState(false)

  const release = result.title ? incognito.torrentName({ hash: "", name: result.title }) : ""
  const local = result.torrentName ? incognito.torrentName({ hash: result.torrentHash ?? "", name: result.torrentName }) : ""
  const lead = release || local
  const matches = release && local && release !== local ? t(LOCAL_TEXT[kind].line, { name: local }) : ""
  const indexer = result.indexerName ? incognito.tracker(result.indexerName) : ""
  const reason = t(runResultReasonKey(result))
  const recheck = result.recheck ? RECHECK[result.recheck] ?? RECHECK.unavailable : undefined
  const reasonTone = recheck ? "text-muted-foreground" : REASON_TONE[result.class]
  const showInstance = namesInstance || runResultShowsInstance(result.class)
  const route = showInstance && result.crossSeedInstanceName
    ? crossSeedRouteText(t, result.instanceName ?? "", result.crossSeedInstanceName, result.class === "added")
    : ""
  const instance = showInstance && !route ? result.instanceName ?? "" : ""
  const detail = result.detail && runResultShowsDetail(result.class) ? incognito.reason(result.detail) : ""
  const isSearchMiss = kind === "library" && (result.reason === "no_site" || result.reason === "no_match")
  const explanation = isSearchMiss && detail ? crossSeedSearchDetail(t, detail, incognito.on) : ""
  const error = isSearchMiss ? "" : detail
  const place = route || instance
  const placeOnPhone = Boolean(place) && (namesInstance || recheck !== undefined)
  const { recovery } = result
  const detailed = Boolean(error || place || recovery)

  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11"
      >
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className={cn("min-w-0 flex-1 font-medium text-foreground", open ? "[overflow-wrap:anywhere]" : "truncate")}>{lead}</span>
          {indexer && <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground max-sm:hidden">{indexer}</span>}
          <span className={cn("shrink-0 text-xs max-sm:hidden", reasonTone)}>{reason}</span>
        </span>
        <span className={cn("flex w-full min-w-0 items-baseline gap-2 text-xs text-muted-foreground", placeOnPhone && "max-sm:flex-col max-sm:items-stretch max-sm:gap-0.5")}>
          <span className={cn("min-w-0 flex-1 sm:hidden", open ? "[overflow-wrap:anywhere]" : "truncate")}>
            {indexer && <>{indexer}<span aria-hidden="true"> · </span></>}
            <span className={reasonTone}>{reason}</span>
          </span>
          <span className={cn("min-w-0 flex-1 max-sm:hidden", open ? "[overflow-wrap:anywhere]" : "truncate")}>{matches}</span>
          {place && <span className={cn("max-w-64 shrink-0 truncate", placeOnPhone ? "max-sm:max-w-full" : "max-sm:hidden")}>{place}</span>}
        </span>
        {recheck && (
          <span className={cn("text-xs font-medium tabular-nums", recheck.tone)}>
            {t(recheck.key)}
            {result.missingBytes !== undefined && result.missingBytes > 0 && (
              <> · {t("runResult.recheck.missing", { size: formatBytes(result.missingBytes) })}</>
            )}
            {recovery && (
              <> · {t("runResult.recovery.space", { size: formatBytes(recovery.copyBytes + recovery.pendingBytes) })}</>
            )}
          </span>
        )}
        {explanation && (
          <span className={cn("w-full text-xs text-muted-foreground", open ? "[overflow-wrap:anywhere]" : "truncate")}>{explanation}</span>
        )}
      </button>
      {open && (matches || detailed) && (
        <div className={cn("mx-2 mb-2 rounded-md bg-muted/40 px-3 py-2 text-xs", !detailed && "sm:hidden")}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
            {matches && <DetailRow label={t(LOCAL_TEXT[kind].label)} value={local} phoneOnly />}
            {error && <DetailRow label={t("runHistory.detail.error")} value={error} />}
            {instance && <DetailRow label={t("runHistory.detail.instance")} value={instance} />}
            {route && <DetailRow label={t("runHistory.detail.route")} value={route} />}
          </dl>
          {recovery && <RecoveryDetails estimate={recovery} missingBytes={result.missingBytes} />}
        </div>
      )}
    </li>
  )
}

function RecoveryDetails({ estimate, missingBytes }: { estimate: NonNullable<CrossSeedRunResult["recovery"]>; missingBytes?: number }) {
  const { t } = useTranslation("crossseed")

  return (
    <section className="mt-2 space-y-1">
      <h4 className="font-medium text-foreground">{t("runResult.recovery.heading")}</h4>
      <dl className="grid grid-cols-[fit-content(60%)_minmax(0,1fr)] gap-x-3 gap-y-1 tabular-nums">
        <DetailRow label={t("runResult.recovery.kept", { count: estimate.keptFiles })} value={formatBytes(estimate.keptBytes)} />
        <DetailRow label={t("runResult.recovery.copy", { count: estimate.copyFiles })} value={formatBytes(estimate.copyBytes)} />
        {estimate.pendingBytes > 0 && <DetailRow label={t("runResult.recovery.pending")} value={formatBytes(estimate.pendingBytes)} />}
        {missingBytes !== undefined && <DetailRow label={t("runResult.recovery.download")} value={formatBytes(missingBytes)} />}
      </dl>
      {estimate.copyFiles > 0 && (
        <p className="text-warning">
          {estimate.sharedPiece && <>{t("runResult.recovery.shared")} </>}
          {t("runResult.recovery.warning")}
        </p>
      )}
    </section>
  )
}

function DetailRow({ label, value, phoneOnly = false }: { label: string; value: string; phoneOnly?: boolean }) {
  return (
    <>
      <dt className={cn("text-muted-foreground", phoneOnly && "sm:hidden")}>{label}</dt>
      <dd className={cn("text-foreground [overflow-wrap:anywhere]", phoneOnly && "sm:hidden")}>{value}</dd>
    </>
  )
}

export function ResultPlaceholder({ lines }: { lines: number }) {
  return (
    <div aria-busy="true" className="-mx-2 animate-appear">
      {Array.from({ length: lines }, (_, line) => (
        <div key={line} className="flex flex-col gap-1.5 px-2 py-2.5 max-sm:min-h-11">
          <Skeleton className={cn("h-3.5", line % 2 === 0 ? "w-3/4" : "w-2/3")} />
          <Skeleton className={cn("h-2.5", line % 3 === 0 ? "w-1/3" : "w-2/5")} />
        </div>
      ))}
    </div>
  )
}
