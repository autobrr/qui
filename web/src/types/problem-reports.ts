/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { SystemNotice } from "./app"
import type {
  CrossSeedGazelleLookup,
  CrossSeedGazelleLookupReason,
  CrossSeedGazelleLookupStatus,
  CrossSeedSearchDecisionTrace,
  SitePick
} from "./crossseed"

export interface ProblemReportMatchPolicy {
  titleRescue: boolean
  individualEpisodes: boolean
  sizeTolerancePercent: number
  allowMissingCandidateGroup: boolean
  skipSizeCheck: boolean
  seasonPack: {
    skipRepackCompare: boolean
    simplifyHdrCompare: boolean
    simplifyWebCompare: boolean
    skipYearCompare: boolean
  }
}

export interface ProblemReportIndexer {
  id: number
  name: string
  reason?: string
}

export interface ProblemReportSearchScope {
  torznabIndexers: ProblemReportIndexer[]
  torznabSkipped: ProblemReportIndexer[]
  torznabSkipReason?: string
  gazelleSites: { site: string; status: CrossSeedGazelleLookupStatus; reason?: CrossSeedGazelleLookupReason | "disabled" | "no_api_key" }[]
}

export type ProblemReportStartedFrom = "menu" | "notice" | "search"

export interface ProblemReportSearch {
  trace?: CrossSeedSearchDecisionTrace
  torrentName: string
  indexerNames: string[]
  gazelleLookups: CrossSeedGazelleLookup[]
}

export interface ProblemReportSearchSubject {
  instanceId: number
  hash: string
  pick: SitePick
  findIndividualEpisodes: boolean
  breakdown: string
  report: ProblemReportSearch
}

export type ProblemReportSearchInputs = Pick<ProblemReportSearchSubject, "instanceId" | "hash" | "pick" | "findIndividualEpisodes">

export type ProblemReportSubject =
  | { startedFrom: "menu"; error?: string }
  | { startedFrom: "notice"; notice: SystemNotice }
  | { startedFrom: "search"; search: ProblemReportSearchSubject }

export type ProblemReportLogScope = "warnings" | "all" | "none"

export interface ProblemReportQuiFacts {
  version: string
  commit?: string
  startedAt: string
  newerRelease?: { version: string; url: string }
  os: string
  arch: string
  appContainer: boolean
  database: "sqlite" | "postgres"
  logLevel: string
  experimentalFeatures: string[]
}

export interface ProblemReportInstanceFacts {
  qbittorrentVersion?: string
  libtorrentVersion?: string
  state: "connected" | "offline" | "disabled"
  torrentCount?: number
}

export interface ProblemReportNoticeFacts {
  kind: string
  severity: string
  reason?: string
  cause: string
  openedAt: string
}

export interface ProblemReportFacts {
  brrbinUrl: string
  qui: ProblemReportQuiFacts
  instances: ProblemReportInstanceFacts[]
  notices: ProblemReportNoticeFacts[]
  logs: { warnings: string[]; all: string[] }
  matchPolicy?: ProblemReportMatchPolicy
  searchScope?: ProblemReportSearchScope
}

export interface BrowserErrorEntry {
  source: "console.error" | "console.warn" | "error" | "unhandledrejection" | "route" | "toast"
  time: string
  message: string
}

export interface ProblemReportBrowserErrors {
  error?: string
  recentErrors?: readonly BrowserErrorEntry[]
}

export interface ProblemReportBrowserFacts extends ProblemReportBrowserErrors {
  route: string
  userAgent: string
  viewportWidth: number
  viewportHeight: number
  devicePixelRatio: number
}

export interface ProblemReportPayload {
  submissionId: string
  text: string
  startedFrom: ProblemReportStartedFrom
  qui: ProblemReportQuiFacts
  instances: ProblemReportInstanceFacts[]
  notices: ProblemReportNoticeFacts[]
  browser: ProblemReportBrowserFacts
  failedRequests: unknown[]
  logs: { scope: ProblemReportLogScope; lines: string[] }
  search?: ProblemReportSearch
  matchPolicy?: ProblemReportMatchPolicy
  searchScope?: ProblemReportSearchScope
}

export type ProblemReportProvider = "github" | "discord"

export type ProblemReportSender =
  | { anonymous: true }
  | { anonymous: false; provider: ProblemReportProvider; name: string }

export type ProblemReportSignInState =
  | { state: "pending" | "done" | "expired" }
  | { state: "refused"; reason?: string }

export interface SentProblemReport {
  id: string
  submissionId: string
  title: string
  sentAt: string
  status: "received"
  text: string
}

export type ProblemReportStatus = "received" | "issue" | "closed"

export interface ListedProblemReport {
  id: string
  title: string
  sentAt: string
  status: ProblemReportStatus
  issue?: { number: number; url: string; closed: boolean }
  reason?: string
  statusChangedAt: string
  sender?: ProblemReportSender
}

export interface SentProblemReportList {
  brrbinUrl: string
  reports: ListedProblemReport[]
}
