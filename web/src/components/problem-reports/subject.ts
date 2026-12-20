/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

import type { ReportOption } from "@/components/problem-reports/selection"
import { gazelleLookupTextKey } from "@/lib/gazelle-lookup"
import type { ProblemReportBrowserErrors, ProblemReportFacts, ProblemReportMatchPolicy, ProblemReportNoticeFacts, ProblemReportPayload, ProblemReportSearch, ProblemReportSearchScope, ProblemReportSubject } from "@/types"

// i18n-namespace: common

export interface FactRow {
  label: string
  value: string
  secondary?: string
  mono?: boolean
  lines?: string[]
}

export type SubjectReport = Pick<ProblemReportPayload, "startedFrom" | "notices" | "search" | "matchPolicy" | "searchScope">

export function reportNotices(subject: ProblemReportSubject, facts: ProblemReportFacts): ProblemReportNoticeFacts[] {
  if (subject.startedFrom !== "notice") return facts.notices
  const opened = facts.notices.find(notice => notice.kind === subject.notice.kind)
  return [opened ?? subject.notice, ...facts.notices.filter(notice => notice !== opened)]
}

export function reportOrigin(subject: ProblemReportSubject, kept: (option: ReportOption) => boolean) {
  return subject.startedFrom === "notice" && !kept(`notice:${subject.notice.kind}`) ? "menu" : subject.startedFrom
}

export function subjectReport(subject: ProblemReportSubject, kept: (option: ReportOption) => boolean, facts: ProblemReportFacts): SubjectReport {
  const startedFrom = reportOrigin(subject, kept)
  const notices = reportNotices(subject, facts).filter(notice => kept(`notice:${notice.kind}`))
  if (subject.startedFrom !== "search" || !kept("search")) return { startedFrom, notices }
  return {
    startedFrom,
    notices,
    search: subject.search.report,
    matchPolicy: facts.matchPolicy,
    searchScope: facts.searchScope,
  }
}

export function searchSummary({ trace, gazelleLookups }: ProblemReportSearch, t: TFunction<"common">): string {
  return trace
    ? t("problemReports.subject.searchSummary", { results: trace.totalResults, matches: trace.finalMatches })
    : t("problemReports.subject.lookupSummary", { lookups: gazelleLookups.length })
}

export function reportKey(report: SubjectReport & ProblemReportBrowserErrors & { excludeFailed?: boolean; excludeLogs?: boolean }): string {
  const text = JSON.stringify(report)
  let sum = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    sum = Math.imul(sum ^ text.charCodeAt(i), 0x01000193)
  }
  return (sum >>> 0).toString(16)
}

function policyKeys({ seasonPack, ...policy }: ProblemReportMatchPolicy): string[] {
  const flags: [boolean, string][] = [
    [policy.titleRescue, "problemReports.facts.policy.titleRescue"],
    [policy.individualEpisodes, "problemReports.facts.policy.individualEpisodes"],
    [policy.allowMissingCandidateGroup, "problemReports.facts.policy.allowMissingCandidateGroup"],
    [policy.skipSizeCheck, "problemReports.facts.policy.skipSizeCheck"],
    [seasonPack.skipRepackCompare, "problemReports.facts.policy.skipRepackCompare"],
    [seasonPack.simplifyHdrCompare, "problemReports.facts.policy.simplifyHdrCompare"],
    [seasonPack.simplifyWebCompare, "problemReports.facts.policy.simplifyWebCompare"],
    [seasonPack.skipYearCompare, "problemReports.facts.policy.skipYearCompare"],
  ]
  return flags.filter(([on]) => on).map(([, key]) => key)
}

function gazelleSiteText({ site, status, reason }: ProblemReportSearchScope["gazelleSites"][number], t: TFunction<"common">): string {
  if (reason === "disabled") return t("problemReports.facts.gazelleOff")
  if (reason === "no_api_key") return t("problemReports.facts.gazelleNoKey")
  return t(gazelleLookupTextKey({ status, reason }), { ns: "torrents", site, detail: "" })
}

export function searchFactRows(facts: ProblemReportFacts, t: TFunction<"common">): FactRow[] {
  const rows: FactRow[] = []
  const { matchPolicy, searchScope } = facts
  if (matchPolicy) {
    rows.push({
      label: t("problemReports.facts.matchPolicy"),
      value: t("problemReports.facts.sizeTolerance", { percent: matchPolicy.sizeTolerancePercent }),
      lines: policyKeys(matchPolicy).map((key) => t(key)),
    })
  }
  if (searchScope) {
    rows.push({
      label: t("problemReports.facts.searchScope"),
      value: t("problemReports.facts.scopeCounts", { indexers: searchScope.torznabIndexers.length, sites: searchScope.gazelleSites.length }),
      lines: [
        ...searchScope.torznabIndexers.map((indexer) => indexer.name),
        ...searchScope.torznabSkipped.map((indexer) => [indexer.name, t("problemReports.facts.skipped"), indexer.reason ?? searchScope.torznabSkipReason].filter(Boolean).join(" · ")),
        ...searchScope.gazelleSites.map((site) => `${site.site} · ${gazelleSiteText(site, t)}`),
      ],
    })
  }
  return rows
}
