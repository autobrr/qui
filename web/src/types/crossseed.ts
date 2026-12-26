/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { IndexerWait, TorznabSearchCacheMetadata } from "./indexers"
import type { FailureReason, SavePath, TorrentCategory, TorrentHash, TorrentName, TorrentTag, TrackerAddress } from "./sensitive"

export interface CrossSeedTorrentInfo {
  instanceId?: number
  instanceName?: string
  hash?: TorrentHash
  name: TorrentName
  category?: TorrentCategory
  size?: number
  progress?: number
  totalFiles?: number
  matchingFiles?: number
  fileCount?: number
  contentType?: string
  searchType?: string
  searchCategories?: number[]
  requiredCaps?: string[]
  discLayout?: boolean
  discMarker?: string
  availableIndexers?: number[]
  filteredIndexers?: number[]
  excludedIndexers?: Record<number, string>
  contentMatches?: string[]
  gazellePlan?: CrossSeedGazelleLookup[]
}

export type CrossSeedGazelleLookupStatus = "will_ask" | "match" | "no_match" | "not_asked" | "failed"

export type CrossSeedGazelleLookupReason =
  | "cooldown"
  | "not_selected"
  | "source_site"
  | "already_seeded"
  | "not_music"
  | "key_rejected"
  | "timed_out"
  | "no_answer"
  | "server_error"
  | "rate_limited"
  | "error"

export interface CrossSeedGazelleLookup {
  site: string
  name: TrackerAddress
  shortName: string
  indexerId: number
  status: CrossSeedGazelleLookupStatus
  reason?: CrossSeedGazelleLookupReason
  detail?: FailureReason
  retryAt?: string
  httpStatus?: number
  replacedIndexerIds?: number[]
}

export interface CrossSeedGazelleSite {
  site: string
  name: string
  shortName: string
  indexerId: number
  active: boolean
  replacedIndexerIds: number[]
}

export interface CrossSeedGazelleSiteSummary {
  site: string
  name: TrackerAddress
  asked: number
  matched: number
  failed: number
  notAsked?: Partial<Record<CrossSeedGazelleLookupReason, number>>
}

export type CrossSeedResultClass = "added" | "exists" | "skipped" | "stranded" | "failed"

export interface CrossSeedInstanceResult {
  instanceId: number
  instanceName: string
  success: boolean
  status: string
  class: CrossSeedResultClass
  message?: FailureReason
  crossSeedInstanceId?: number
  crossSeedInstanceName?: string
  matchedTorrent?: {
    hash: TorrentHash
    name: TorrentName
    progress: number
    size: number
  }
}

export interface CrossSeedTorrentSearchResult {
  indexer: TrackerAddress
  indexerId: number
  title: TorrentName
  downloadUrl: string
  infoUrl?: string
  size: number
  seeders: number
  leechers: number
  categoryId: number
  categoryName: string
  publishDate: string
  downloadVolumeFactor: number
  uploadVolumeFactor: number
  guid: string
  infoHashV1?: TorrentHash
  infoHashV2?: TorrentHash
  imdbId?: string
  tvdbId?: string
  matchReason?: string
  matchScore: number
}

export type CrossSeedQueryDegradedReason = "arr_lookup_failed" | "arr_no_ids"

export interface CrossSeedSearchRejectedCandidate {
  indexer: TrackerAddress
  indexerId: number
  title: TorrentName
  size: number
  reason: string
}

export type CrossSeedSearchIndexerStatus = "searched" | "not_covered" | "error" | "excluded"

export interface CrossSeedSearchIndexerOutcome {
  indexerId: number
  status: CrossSeedSearchIndexerStatus
  detail?: FailureReason
  wait?: IndexerWait
  candidates: number
}

export interface CrossSeedSearchDecisionTrace {
  sourceSize: number
  tolerancePercent: number
  totalResults: number
  sizeFiltered: number
  releaseFiltered: number
  lateContentFiltered: number
  duplicateFiltered: number
  finalMatches: number
  rejectionCounts?: Record<string, number>
  rejectedCandidates?: CrossSeedSearchRejectedCandidate[]
  indexers?: CrossSeedSearchIndexerOutcome[]
}

export interface CrossSeedTorrentSearchResponse {
  sourceTorrent: CrossSeedTorrentInfo
  results: CrossSeedTorrentSearchResult[]
  cache?: TorznabSearchCacheMetadata
  partial?: boolean
  queryDegraded?: CrossSeedQueryDegradedReason
  gazelleLookups?: CrossSeedGazelleLookup[]
  torznabFailed?: boolean
  decisionTrace?: CrossSeedSearchDecisionTrace
}

export interface CrossSeedTorrentSearchSelection {
  indexerId: number
  indexer: string
  downloadUrl: string
  title: string
  guid?: string
}

export interface CrossSeedApplyResult {
  title: TorrentName
  indexer: TrackerAddress
  torrentName?: TorrentName
  infoHash?: TorrentHash
  success: boolean
  instanceResults?: CrossSeedInstanceResult[]
  error?: FailureReason
}

export interface CrossSeedApplyResponse {
  results: CrossSeedApplyResult[]
}

export interface ManualCrossSeedProposal {
  hash: TorrentHash
  name: TorrentName
  size: number
  category: TorrentCategory
  effectiveSavePath: SavePath
  overlapBytes: number
  overlapFraction: number
}

export interface ManualCrossSeedProposalsResponse {
  packMode: boolean
  packEpisodeCount: number
  assemblyUnavailableReason: string
  proposalLimit: number
  proposalsTruncated: boolean
  sourceName: TorrentName
  sourceSize: number
  sourceFileCount: number
  defaultTags: TorrentTag[]
  pinnedCategory: TorrentCategory
  proposals: ManualCrossSeedProposal[]
}

export interface ManualAssembleRequest {
  instanceId: number
  torrentData: string
  targetHashes: string[]
  category?: string
  tags?: string[]
}

export interface ManualAssembleResponse {
  ready: boolean
  applied: boolean
  reason: string
  message: FailureReason
  targets: { hash: TorrentHash; name: TorrentName; reason: string }[]
  matchedEpisodes: number
  totalEpisodes: number
  coverage: number
  linkedBytes: number
  missingBytes: number
  destination: SavePath
  defaultCategory: TorrentCategory
  linkMode: string
}

export interface ManualCrossSeedApplyResponse {
  success: boolean
  results: CrossSeedInstanceResult[]
}

export interface CrossSeedBlocklistEntry {
  instanceId: number
  infoHash: TorrentHash
  note?: string
  torrentName?: TorrentName
  tracker?: TrackerAddress
  createdAt: string
}

export type CrossSeedRecheck = "checking" | "seeding" | "resumed" | "incomplete" | "over_budget" | "mismatch" | "auto_resume_disabled" | "unavailable"

export interface CrossSeedRunResult {
  recheck?: CrossSeedRecheck
  missingBytes?: number
  recovery?: {
    keptFiles: number
    keptBytes: number
    copyFiles: number
    copyBytes: number
    pendingBytes: number
    sharedPiece?: boolean
  }
  seq: number
  class: CrossSeedResultClass
  reason: string
  title?: TorrentName
  indexerName?: TrackerAddress
  torrentHash?: TorrentHash
  torrentName?: TorrentName
  instanceId?: number
  instanceName?: string
  crossSeedInstanceId?: number
  crossSeedInstanceName?: string
  detail?: FailureReason
  at: string
}

export type CrossSeedResultClassCounts = Record<CrossSeedResultClass, number>

export type CrossSeedResultReasonCounts = Partial<Record<CrossSeedResultClass, Record<string, number>>>

export interface CrossSeedRunResultsPage {
  results: CrossSeedRunResult[]
  total: number
  classCounts: CrossSeedResultClassCounts
  reasonCounts: CrossSeedResultReasonCounts
  resultsKept: boolean
  skippedKept: boolean
  upTo: number
  newResults: number
  newReasonCounts: CrossSeedResultReasonCounts
}

export type CrossSeedRunFilter = "all" | "added" | "failed"

export interface CrossSeedRunCounts {
  recheckCounts?: Partial<Record<CrossSeedRecheck, number>>
  counts: CrossSeedResultClassCounts
  reasonCounts: CrossSeedResultReasonCounts
}

export type CrossSeedRunListItem = CrossSeedRun & CrossSeedRunCounts

export interface RunList<Run> {
  runs: Run[]
  filterCounts: Record<CrossSeedRunFilter, number>
  summary: {
    lastRun: Run | null
    added7Days: number
    failed7Days: number
  }
  hasOlder: boolean
}

export type CrossSeedRunList = RunList<CrossSeedRunListItem>

export interface RunListParams {
  limit?: number
  offset?: number
  filter?: CrossSeedRunFilter
}

export interface RunResultsParams {
  limit?: number
  offset?: number
  upTo?: number
  class?: CrossSeedResultClass
  reason?: string
  q?: string
  instanceId?: number
}

export interface CrossSeedRun {
  id: number
  triggeredBy: string
  mode: "auto" | "manual"
  status: "pending" | "running" | "success" | "partial" | "failed"
  startedAt: string
  completedAt?: string
  totalFeedItems: number
  candidatesFound: number
  crossSeedsAdded: number
  candidatesFailed: number
  candidatesSkipped: number
  message?: FailureReason
  errorMessage?: FailureReason
  dryRun: boolean
  resultsKept: boolean
  createdAt: string
}

export interface SeasonPackCategoryRule {
  resolution: string
  source: string
  category: string
}

export interface CategoryMappingRule {
  categories: string[]
  contentType: string
}

export interface CrossSeedAutomationSettings {
  enabled: boolean
  runIntervalMinutes: number
  targetInstanceIds: number[]
  targetIndexerIds: number[]
  rssSourceCategories: string[]
  rssSourceTags: string[]
  rssSourceExcludeCategories: string[]
  rssSourceExcludeTags: string[]
  webhookSourceCategories: string[]
  webhookSourceTags: string[]
  webhookSourceExcludeCategories: string[]
  webhookSourceExcludeTags: string[]
  findIndividualEpisodes: boolean
  autoResumeMaxDownloadMb: number
  pooledPartialCompletionEnabled: boolean
  useCategoryFromIndexer: boolean
  useCrossCategoryAffix: boolean
  categoryAffixMode: "prefix" | "suffix"
  categoryAffix: string
  useCustomCategory: boolean
  customCategory: string
  runExternalProgramId?: number | null
  categoryMappingRules: CategoryMappingRule[]
  rssAutomationTags: string[]
  seededSearchTags: string[]
  completionSearchTags: string[]
  webhookTags: string[]
  inheritSourceTags: boolean
  skipAutoResumeRss: boolean
  skipAutoResumeSeededSearch: boolean
  skipAutoResumeCompletion: boolean
  skipAutoResumeWebhook: boolean
  skipRecheck: boolean
  rescueTitleMismatches: boolean
  skipPieceBoundarySafetyCheck: boolean
  useHardlinks: boolean
  hardlinkBaseDir: string
  hardlinkDirPreset: "flat" | "by-tracker" | "by-instance"
  gazelleEnabled: boolean
  redactedApiKey: string
  orpheusApiKey: string
  seasonPackEnabled: boolean
  seasonPackAutomationEnabled: boolean
  seasonPackSkipRepackCompare: boolean
  seasonPackSimplifyHdrCompare: boolean
  seasonPackSimplifyWebCompare: boolean
  seasonPackSkipYearCompare: boolean
  seasonPackCoverageThreshold: number
  seasonPackTags: string[]
  seasonPackCategory: string
  seasonPackCategoryRules: SeasonPackCategoryRule[]
  seasonPackTvdbApiKey?: string
  seasonPackTvdbPin?: string
  createdAt?: string
  updatedAt?: string
}

export interface CrossSeedAutomationSettingsPatch {
  enabled?: boolean
  runIntervalMinutes?: number
  targetInstanceIds?: number[]
  targetIndexerIds?: number[]
  rssSourceCategories?: string[]
  rssSourceTags?: string[]
  rssSourceExcludeCategories?: string[]
  rssSourceExcludeTags?: string[]
  webhookSourceCategories?: string[]
  webhookSourceTags?: string[]
  webhookSourceExcludeCategories?: string[]
  webhookSourceExcludeTags?: string[]
  findIndividualEpisodes?: boolean
  autoResumeMaxDownloadMb?: number
  pooledPartialCompletionEnabled?: boolean
  useCategoryFromIndexer?: boolean
  useCrossCategoryAffix?: boolean
  categoryAffixMode?: "prefix" | "suffix"
  categoryAffix?: string
  useCustomCategory?: boolean
  customCategory?: string
  runExternalProgramId?: number | null
  categoryMappingRules?: CategoryMappingRule[]
  rssAutomationTags?: string[]
  seededSearchTags?: string[]
  completionSearchTags?: string[]
  webhookTags?: string[]
  inheritSourceTags?: boolean
  skipAutoResumeRss?: boolean
  skipAutoResumeSeededSearch?: boolean
  skipAutoResumeCompletion?: boolean
  skipAutoResumeWebhook?: boolean
  skipRecheck?: boolean
  rescueTitleMismatches?: boolean
  skipPieceBoundarySafetyCheck?: boolean
  useHardlinks?: boolean
  hardlinkBaseDir?: string
  hardlinkDirPreset?: "flat" | "by-tracker" | "by-instance"
  gazelleEnabled?: boolean
  redactedApiKey?: string
  orpheusApiKey?: string
  seasonPackEnabled?: boolean
  seasonPackAutomationEnabled?: boolean
  seasonPackSkipRepackCompare?: boolean
  seasonPackSimplifyHdrCompare?: boolean
  seasonPackSimplifyWebCompare?: boolean
  seasonPackSkipYearCompare?: boolean
  seasonPackCoverageThreshold?: number
  seasonPackTags?: string[]
  seasonPackCategory?: string
  seasonPackCategoryRules?: SeasonPackCategoryRule[]
  seasonPackTvdbApiKey?: string
  seasonPackTvdbPin?: string
}

export interface CrossSeedAutomationStatus {
  settings: CrossSeedAutomationSettings
  lastRun?: CrossSeedRun | null
  nextRunAt?: string
  running: boolean
}

export interface CrossSeedSearchFilters {
  categories: TorrentCategory[]
  tags: TorrentTag[]
  excludeCategories?: TorrentCategory[]
  excludeTags?: TorrentTag[]
}

export interface SitePick {
  indexerIds: number[]
  gazelleSites: string[]
}

export interface CrossSeedSearchSettings extends SitePick {
  instanceId?: number | null
  instanceIds?: number[]
  categories: string[]
  tags: string[]
  excludeCategories: string[]
  excludeTags: string[]
  intervalSeconds: number
  cooldownMinutes: number
  maxAddedAgeDays: number
  skipIndividualEpisodes: boolean
  scheduleEnabled: boolean
  scheduleIntervalHours: number
  scheduleMaxSearches: number
  scheduleMaxAgeDays: number
  createdAt?: string
  updatedAt?: string
}

export type CrossSeedSearchSettingsPatch = Partial<Omit<CrossSeedSearchSettings, "createdAt" | "updatedAt">>

export type CrossSeedSearchResultStatus = "added" | "skipped" | "failed"

export interface CrossSeedSearchResult {
  torrentHash: TorrentHash
  torrentName: TorrentName
  indexerName: TrackerAddress
  releaseTitle: TorrentName
  status: CrossSeedSearchResultStatus
  message?: FailureReason
  reason?: string
  processedAt: string
  instanceId?: number
  instanceName?: string
  crossSeedInstanceId?: number
  crossSeedInstanceName?: string
}

export type CrossSeedSearchRunKind = "scheduled" | "manual"

export interface CrossSeedSearchRun {
  id: number
  instanceId?: number
  instanceIds?: number[]
  kind: CrossSeedSearchRunKind
  status: "running" | "success" | "partial" | "failed" | "canceled"
  startedAt: string
  completedAt?: string
  totalTorrents: number
  processed: number
  torrentsWithCrossSeeds: number
  crossSeedsAdded: number
  torrentsFailed: number
  torrentsSkipped: number
  message?: FailureReason
  errorMessage?: FailureReason
  filters: CrossSeedSearchFilters
  indexerIds: number[]
  intervalSeconds: number
  cooldownMinutes: number
  resultsKept: boolean
  gazelleSummary?: CrossSeedGazelleSiteSummary[]
  searchLimit?: number
  waitingTorrents?: number
  sources?: CrossSeedSearchSource[]
  createdAt: string
}

export type LibraryRunListItem = CrossSeedSearchRun & CrossSeedRunCounts

export type LibraryRunList = RunList<LibraryRunListItem>

export interface CrossSeedSearchCandidate {
  instanceId?: number
  torrentHash: TorrentHash
  torrentName: TorrentName
  category?: TorrentCategory
  tags: TorrentTag[]
}

export type CrossSeedSearchSourceState =
  | "pending"
  | "searching"
  | "completed"
  | "nothing_due"
  | "no_matches"
  | "unavailable"
  | "interrupted"
  | "disabled"
  | "stopped"

export interface CrossSeedSearchSource {
  instanceId: number
  instanceName: string
  state: CrossSeedSearchSourceState
  crossSeedInstanceId?: number
  crossSeedInstanceName?: string
  unavailableInstanceId?: number
  unavailableInstanceName?: string
  unavailableCause?: string
  totalTorrents: number
  processed: number
  torrentsWithCrossSeeds: number
  crossSeedsAdded: number
  torrentsFailed: number
  torrentsSkipped: number
  waitingTorrents: number
  reasonCounts: Record<string, number>
  gazelleSummary?: CrossSeedGazelleSiteSummary[]
}

export interface CrossSeedSearchStatus {
  running: boolean
  run?: CrossSeedSearchRun
  currentTorrent?: CrossSeedSearchCandidate
  recentResults: CrossSeedSearchResult[]
  nextRunAt?: string
  nextScheduledRunAt?: string
  effectiveIntervalSeconds?: number
  secondsPerTorrent?: number
  sources?: CrossSeedSearchSource[]
}

export interface SeasonPackRun {
  id: number
  torrentName: TorrentName
  phase: "check" | "apply" | "resume"
  status: "ready" | "ready_no_threshold" | "skipped" | "applied" | "failed"
  reason: string
  message: FailureReason
  instanceId?: number
  addedInstanceId?: number
  matchedEpisodes: number
  totalEpisodes: number
  coverage: number
  linkMode?: string
  createdAt: string
}

export interface CrossSeedRouteRow {
  baseDir: SavePath
  mappedPath: SavePath
}

export interface CrossSeedRoute {
  sourceInstanceId: number
  crossSeedInstanceId: number
  rows: CrossSeedRouteRow[]
}

export interface CrossSeedRouteStatus extends CrossSeedRoute {
  rows: (CrossSeedRouteRow & { routedTorrents: number | null })[]
  brokenRule?: FailureReason
}

export type CrossSeedRouteTestRowResult = "sees" | "seesFolderNotMarker" | "cannotSeeFolder" | "cannotWrite"

export interface CrossSeedRouteTestResult {
  crossSeedUnavailable?: FailureReason
  rows: { baseDir: SavePath; listedPath: SavePath; result: CrossSeedRouteTestRowResult; error?: FailureReason }[]
}
