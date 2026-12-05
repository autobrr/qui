/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { TorznabSearchCacheMetadata, TorznabSearchResponse, TorznabSearchResult } from "@/types"

export interface RawTorznabSearchResult {
  indexer: string
  indexer_id: number
  title: string
  download_url: string
  info_url?: string
  size: number
  seeders: number
  leechers: number
  category_id: number
  category_name: string
  publish_date: string
  download_volume_factor: number
  upload_volume_factor: number
  guid: string
  imdb_id?: string
  tvdb_id?: string
  source?: string
  collection?: string
  group?: string
}

export interface RawTorznabSearchResponse {
  results: RawTorznabSearchResult[]
  total: number
  cache?: TorznabSearchCacheMetadata
  partial?: boolean
  missingIndexerIds?: number[]
  jobId?: number
}

export function toTorznabSearchResult(result: RawTorznabSearchResult): TorznabSearchResult {
  return {
    indexer: result.indexer,
    indexerId: result.indexer_id,
    title: result.title,
    downloadUrl: result.download_url,
    infoUrl: result.info_url,
    size: result.size,
    seeders: result.seeders,
    leechers: result.leechers,
    categoryId: result.category_id,
    categoryName: result.category_name,
    publishDate: result.publish_date,
    downloadVolumeFactor: result.download_volume_factor,
    uploadVolumeFactor: result.upload_volume_factor,
    guid: result.guid,
    imdbId: result.imdb_id,
    tvdbId: result.tvdb_id,
    source: result.source,
    collection: result.collection,
    group: result.group,
  }
}

export function toTorznabSearchResponse(response: RawTorznabSearchResponse): TorznabSearchResponse {
  return { ...response, results: response.results.map(toTorznabSearchResult) }
}
