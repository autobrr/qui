/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { toTorznabSearchResponse, toTorznabSearchResult, type RawTorznabSearchResponse, type RawTorznabSearchResult } from "@/lib/torznab-search-result"
import type { TorznabSearchRequest, TorznabSearchResponse, TorznabSearchResult } from "@/types"

type SearchStreamLine =
  | { type: "results"; indexerIds: number[]; results: RawTorznabSearchResult[] }
  | { type: "done"; response: RawTorznabSearchResponse }
  | { type: "error"; error: string }

class SearchFailed extends Error {}

class StreamBroken extends Error {}

async function readSearchStream(response: Response, onResults: (results: TorznabSearchResult[]) => void): Promise<TorznabSearchResponse> {
  if (!response.ok || !response.body || !response.headers.get("Content-Type")?.startsWith("application/x-ndjson")) throw new StreamBroken()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffered = ""
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new StreamBroken()
      buffered += decoder.decode(value, { stream: true })
      let end = buffered.indexOf("\n")
      while (end >= 0) {
        const text = buffered.slice(0, end)
        buffered = buffered.slice(end + 1)
        end = buffered.indexOf("\n")
        if (text.trim() === "") continue
        const line: SearchStreamLine = JSON.parse(text)
        if (line.type === "results") onResults(line.results.map(toTorznabSearchResult))
        else if (line.type === "done") return toTorznabSearchResponse(line.response)
        else throw new SearchFailed(line.error)
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}

export async function streamTorznabSearch(request: TorznabSearchRequest, onResults: (results: TorznabSearchResult[]) => void): Promise<TorznabSearchResponse> {
  if (request.limit !== undefined || request.offset !== undefined) return api.searchTorznab(request)
  try {
    return await readSearchStream(await api.openTorznabSearchStream(request), onResults)
  } catch (error) {
    if (error instanceof SearchFailed) throw error
    return api.searchTorznab(request)
  }
}
