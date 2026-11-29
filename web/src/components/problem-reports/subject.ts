/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TFunction } from "i18next"

import { gazelleLookupTextKey } from "@/lib/gazelle-lookup"
import type { ProblemReportFacts, ProblemReportMatchPolicy, ProblemReportNoticeFacts, ProblemReportPayload, ProblemReportSearchScope, ProblemReportSearchSubject, ProblemReportSubject, SystemNotice } from "@/types"

// i18n-namespace: common

export interface FactRow {
  label: string
  value: string
  secondary?: string
  mono?: boolean
  lines?: string[]
}

export type SubjectReport = Pick<ProblemReportPayload, "startedFrom" | "notices" | "search" | "matchPolicy" | "searchScope">

export function subjectReport(subject: ProblemReportSubject, kept: boolean, facts: ProblemReportFacts): SubjectReport {
  switch (subject.startedFrom) {
    case "menu":
      return { startedFrom: "menu", notices: facts.notices }
    case "notice":
      return kept
        ? { startedFrom: "notice", notices: subjectFirst(facts.notices, subject.notice) }
        : { startedFrom: "menu", notices: facts.notices.filter((notice) => notice.kind !== subject.notice.kind) }
    case "search":
      return {
        startedFrom: "search",
        notices: facts.notices,
        search: kept ? subject.search.report : undefined,
        matchPolicy: facts.matchPolicy,
        searchScope: facts.searchScope,
      }
  }
}

function subjectFirst(notices: ProblemReportNoticeFacts[], subject: SystemNotice): ProblemReportNoticeFacts[] {
  const open = notices.find((notice) => notice.kind === subject.kind)
  return [open ?? subject, ...notices.filter((notice) => notice !== open)]
}

export function subjectKey(subject: ProblemReportSubject, kept: boolean): string {
  switch (subject.startedFrom) {
    case "menu":
      return "menu"
    case "notice":
      return kept ? `notice:${subject.notice.kind}` : "menu"
    case "search":
      return `search:${searchSnapshot(subject.search)}:${kept}`
  }
}

function searchSnapshot({ instanceId, hash, pick, findIndividualEpisodes, report }: ProblemReportSearchSubject): string {
  const text = JSON.stringify({ instanceId, hash, pick, findIndividualEpisodes, report })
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
