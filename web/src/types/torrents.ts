/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QBittorrentAppInfo } from "./app"
import type { InstanceError } from "./instances"
import type { FilePath, PeerAddress, SavePath, TorrentCategory, TorrentComment, TorrentCreatedBy, TorrentHash, TorrentName, TorrentTags, TrackerAddress, TrackerMessage } from "./sensitive"

export interface TorrentSelection {
  targets?: Array<{ instanceId: number; hash: string }>
  selectAll?: boolean
  filters?: TorrentFilters
  search?: string
  excludeHashes?: string[]
  excludeTargets?: Array<{ instanceId: number; hash: string }>
  instanceIds?: number[]
}

export interface UnregisteredDeleteWarning {
  count: number
  since?: string
  trackers: Array<{ host: TrackerAddress; count: number }>
}

export interface TorrentTracker {
  url: TrackerAddress
  status: number
  num_peers: number
  num_seeds: number
  num_leeches: number
  num_downloaded: number
  msg: TrackerMessage
}

export interface TorrentProperties {
  addition_date: number
  comment: TorrentComment
  completion_date: number
  created_by: TorrentCreatedBy
  creation_date: number
  dl_limit: number
  dl_speed: number
  dl_speed_avg: number
  download_path: SavePath
  eta: number
  hash: TorrentHash
  infohash_v1: TorrentHash
  infohash_v2: TorrentHash
  is_private: boolean
  last_seen: number
  name: TorrentName
  nb_connections: number
  nb_connections_limit: number
  peers: number
  peers_total: number
  piece_size: number
  pieces_have: number
  pieces_num: number
  reannounce: number
  save_path: SavePath
  seeding_time: number
  seeds: number
  seeds_total: number
  share_ratio: number
  time_elapsed: number
  total_downloaded: number
  total_downloaded_session: number
  total_size: number
  total_uploaded: number
  total_uploaded_session: number
  total_wasted: number
  up_limit: number
  up_speed: number
  up_speed_avg: number
}

export interface TorrentFile {
  availability: number
  index: number
  is_seed?: boolean
  name: FilePath
  piece_range: number[]
  priority: number
  progress: number
  size: number
}

export interface TorrentFileMediaInfoField {
  name: string
  value: string
}

export interface TorrentFileMediaInfoStream {
  kind: string
  fields: TorrentFileMediaInfoField[]
}

export interface TorrentFileMediaInfoResponse {
  fileIndex: number
  relativePath: FilePath
  streams: TorrentFileMediaInfoStream[]
  rawJSON: string
}

export interface Torrent {
  added_on: number
  amount_left: number
  auto_tmm: boolean
  availability: number
  category: TorrentCategory
  completed: number
  completion_on: number
  content_path: SavePath
  dl_limit: number
  dlspeed: number
  download_path: SavePath
  downloaded: number
  downloaded_session: number
  eta: number
  f_l_piece_prio: boolean
  force_start: boolean
  hash: TorrentHash
  infohash_v1: TorrentHash
  infohash_v2: TorrentHash
  popularity?: number
  private?: boolean
  comment?: TorrentComment
  created_by?: TorrentCreatedBy
  last_activity: number
  max_ratio: number
  max_seeding_time: number
  max_inactive_seeding_time?: number
  name: TorrentName
  num_complete: number
  num_incomplete: number
  num_leechs: number
  num_seeds: number
  pieces_have?: number
  pieces_num?: number
  priority: number
  progress: number
  ratio: number
  ratio_limit: number
  reannounce?: number
  save_path: SavePath
  seeding_time: number
  seeding_time_limit: number
  inactive_seeding_time_limit?: number
  share_limit_action?: string
  share_limits_mode?: string
  seen_complete: number
  seq_dl: boolean
  size: number
  state: string
  super_seeding: boolean
  tags: TorrentTags
  time_active: number
  total_size: number
  tracker: TrackerAddress
  trackers_count: number
  trackers?: TorrentTracker[]
  tracker_health?: "unregistered" | "tracker_down" | "tracker_error"
  qui_helper?: "transfer" | "share"
  up_limit: number
  uploaded: number
  uploaded_session: number
  upspeed: number
  copy_group?: CopyGroupRow
  scheduled_delete?: ScheduledDeleteRow
}

export interface ScheduledDeleteRow {
  seeding_time_seconds?: number
  ratio?: number
  delete_files: boolean
  block_cross_seeds?: boolean
}

export interface CopyGroupRow {
  id: string
  first_sorted?: { instance_id: number; hash: string }
}

export interface DuplicateTorrentMatch {
  hash: TorrentHash
  infohash_v1?: TorrentHash
  infohash_v2?: TorrentHash
  name: TorrentName
  matched_hashes?: string[]
}

export interface TorrentStats {
  total: number
  downloading: number
  seeding: number
  paused: number
  error: number
  totalDownloadSpeed?: number
  totalUploadSpeed?: number
  totalDownloadData?: number
  totalUploadData?: number
  totalSize?: number
  totalRemainingSize?: number
  totalSeedingSize?: number
  uniqueSize?: number
  uniqueSeedingSize?: number
}

export interface CacheMetadata {
  source: "cache" | "fresh"
  age: number
  isStale: boolean
  nextRefresh?: string
}

export interface TorrentCounts {
  status: Record<string, number>
  categories: Record<string, number>
  categorySizes?: Record<string, number>
  tags: Record<string, number>
  tagSizes?: Record<string, number>
  trackers: Record<string, number>
  total: number
}

export interface TorrentFilters {
  hashes?: string[]
  status: string[]
  excludeStatus: string[]
  categories: string[]
  excludeCategories: string[]
  expandedCategories?: string[]
  expandedExcludeCategories?: string[]
  tags: string[]
  excludeTags: string[]
  trackers: string[]
  excludeTrackers: string[]
  expr?: string
}

export interface FilterView {
  id: number
  name: string
  filters: Partial<TorrentFilters>
  createdAt: string
  updatedAt: string
}

export interface FilterViewInput {
  name: string
  filters: Partial<TorrentFilters>
}

export interface InstanceMeta {
  connected: boolean
  hasDecryptionError: boolean
  recentErrors?: InstanceError[]
  connectionStatus?: string
}

export interface TorrentResponse {
  torrents: Torrent[]
  crossInstanceTorrents?: CrossInstanceTorrent[]
  cross_instance_torrents?: CrossInstanceTorrent[]
  total: number
  activeTaskCount?: number
  stats?: TorrentStats
  counts?: TorrentCounts
  categories?: Record<string, Category>
  tags?: string[]
  serverState?: ServerState
  appInfo?: QBittorrentAppInfo
  useSubcategories?: boolean
  cacheMetadata?: CacheMetadata
  hasMore?: boolean
  partialResults?: boolean
  trackerHealthSupported?: boolean
  isCrossInstance?: boolean
  instanceMeta?: InstanceMeta
  webAPIVersions?: Record<number, string>
  windowPageCount?: number
  copyGroupsReady?: boolean
  exprError?: string
}

export interface AddTorrentExisting {
  hash: TorrentHash
  name: TorrentName
}

export interface AddTorrentFailedURL {
  url: string
  error: string
  existing?: AddTorrentExisting
}

export interface AddTorrentFailedFile {
  filename: string
  error: string
  existing?: AddTorrentExisting
}

export interface AddTorrentResponse {
  message: string
  added: number
  failed: number
  failedURLs?: AddTorrentFailedURL[]
  failedFiles?: AddTorrentFailedFile[]
}

export interface CrossInstanceTorrent extends Torrent {
  instanceId: number
  instanceName: string
}

export interface TorrentStreamMeta {
  instanceId: number
  rid?: number
  fullUpdate?: boolean
  timestamp: string
  lastSuccessfulSync?: string
  retryInSeconds?: number
  streamKey?: string
}

export interface TorrentStreamVersion {
  major: number
  minor: number
}

export interface TorrentStreamDelta {
  order?: string[]
  baseVersion: TorrentStreamVersion
}

export interface TorrentStreamPayload {
  type: "init" | "update" | "delta" | "stream-error" | "heartbeat"
  data?: TorrentResponse
  delta?: TorrentStreamDelta
  meta?: TorrentStreamMeta
  version?: TorrentStreamVersion
  error?: string
}

export interface Category {
  name: TorrentCategory
  savePath: SavePath
}

export interface ServerState {
  connection_status: string
  dht_nodes: number
  dl_info_data: number
  dl_info_speed: number
  dl_rate_limit: number
  up_info_data: number
  up_info_speed: number
  up_rate_limit: number
  queueing: boolean
  use_alt_speed_limits: boolean
  use_subcategories?: boolean
  refresh_interval: number
  alltime_dl?: number
  alltime_ul?: number
  total_wasted_session?: number
  global_ratio?: string
  total_peer_connections?: number
  free_space_on_disk?: number
  average_time_queue?: number
  queued_io_jobs?: number
  read_cache_hits?: string
  read_cache_overload?: string
  total_buffers_size?: number
  total_queued_size?: number
  write_cache_overload?: string
  last_external_address_v4?: string
  last_external_address_v6?: string
}

export interface InstanceDisk {
  freeBytes: number | null
  totalBytes: number | null
}

export interface TransferInfo {
  connection_status: string
  dht_nodes: number
  dl_info_data: number
  dl_info_speed: number
  dl_rate_limit: number
  up_info_data: number
  up_info_speed: number
  up_rate_limit: number
}

export interface TorrentPeer {
  ip?: PeerAddress
  port?: number
  connection?: string
  flags?: string
  flags_desc?: string
  client?: string
  progress: number
  dl_speed?: number
  up_speed?: number
  downloaded?: number
  uploaded?: number
  relevance?: number
  files?: string
  country?: string
  country_code?: string
  peer_id_client?: string
}

export interface SortedPeer extends TorrentPeer {
  key: string
}

export interface TorrentPeersResponse {
  peers?: Record<string, TorrentPeer>
  peers_removed?: string[]
  rid: number
  show_flags?: boolean
}

export interface SortedPeersResponse extends TorrentPeersResponse {
  sorted_peers?: SortedPeer[]
}

export interface WebSeed {
  url: string
}

export type DiscScanStatus = "pending" | "scanning" | "completed" | "failed" | "canceled"

export interface DiscScanRun {
  id: number
  instanceId: number
  torrentHash: TorrentHash
  discPath: string
  resolvedPath: string
  status: DiscScanStatus
  errorMessage?: string
  processedBytes: number
  totalBytes: number
  queuePosition?: number
  quickSummary?: string
  forumsBlock?: string
  createdAt: string
  startedAt?: string
  completedAt?: string
}
