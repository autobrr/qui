/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"

import { streamTorznabSearch } from "@/lib/search-stream"
import { server } from "@/test/msw/server"
import "@/i18n"

function row(indexerId: number, title: string) {
  return {
    indexer: `Indexer ${indexerId}`,
    indexer_id: indexerId,
    title,
    download_url: `http://indexer${indexerId}.example.invalid/dl/1`,
    size: 100,
    seeders: 5,
    leechers: 1,
    category_id: 2000,
    category_name: "Movies",
    publish_date: "2026-11-24T08:00:00Z",
    download_volume_factor: 1,
    upload_volume_factor: 1,
    guid: title,
  }
}

const fast = row(1, "Fast.Movie.2025.1080p-GRP")
const slow = row(2, "Slow.Movie.2025.1080p-GRP")

function ndjson(lines: unknown[]) {
  const encoder = new TextEncoder()
  const text = lines.map(line => JSON.stringify(line) + "\n").join("")
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const cut = Math.floor(text.length / 2)
      controller.enqueue(encoder.encode(text.slice(0, cut)))
      controller.enqueue(encoder.encode(text.slice(cut)))
      controller.close()
    },
  })
  return new HttpResponse(body, { headers: { "Content-Type": "application/x-ndjson" } })
}

function plainSearch(onCall: () => void) {
  return http.post("*/api/torznab/search", () => {
    onCall()
    return HttpResponse.json({ results: [fast, slow], total: 2 })
  })
}

describe("streamTorznabSearch", () => {
  it("hands over the rows of each indexer as its line arrives and returns the done answer", async () => {
    let plainCalls = 0
    server.use(
      http.post("*/api/torznab/search/stream", () => ndjson([
        { type: "results", indexerIds: [1], results: [fast] },
        { type: "results", indexerIds: [2], results: [slow] },
        { type: "done", response: { results: [slow, fast], total: 2, jobId: 7 } },
      ])),
      plainSearch(() => plainCalls++)
    )

    const arrived: string[][] = []
    const response = await streamTorznabSearch({ query: "movie" }, results => arrived.push(results.map(result => result.title)))

    expect(arrived).toEqual([[fast.title], [slow.title]])
    expect(response.results.map(result => result.indexerId)).toEqual([2, 1])
    expect(response.jobId).toBe(7)
    expect(response.results[1].downloadUrl).toBe(fast.download_url)
    expect(plainCalls).toBe(0)
  })

  it.each([
    ["an older server without the route", () => HttpResponse.json({ error: "Not found" }, { status: 404 })],
    ["a stream that ends before done", () => ndjson([{ type: "results", indexerIds: [1], results: [fast] }])],
  ])("falls back to the plain search on %s", async (_name, answer) => {
    let plainCalls = 0
    server.use(http.post("*/api/torznab/search/stream", answer), plainSearch(() => plainCalls++))

    const response = await streamTorznabSearch({ query: "movie" }, () => undefined)

    expect(plainCalls).toBe(1)
    expect(response.results.map(result => result.title)).toEqual([fast.title, slow.title])
  })

  it.each([
    ["an offset", { offset: 1 }],
    ["a limit", { limit: 1 }],
  ])("shows no early rows for a search with %s, because the final page can leave them out", async (_name, paging) => {
    let plainCalls = 0
    server.use(
      http.post("*/api/torznab/search/stream", () => ndjson([
        { type: "results", indexerIds: [1], results: [fast] },
        { type: "done", response: { results: [slow], total: 2 } },
      ])),
      plainSearch(() => plainCalls++)
    )

    const arrived: string[][] = []
    await streamTorznabSearch({ query: "movie", ...paging }, results => arrived.push(results.map(result => result.title)))

    expect(arrived).toEqual([])
    expect(plainCalls).toBe(1)
  })

  it("reports a failed search without a second search", async () => {
    let plainCalls = 0
    server.use(
      http.post("*/api/torznab/search/stream", () => ndjson([{ type: "error", error: "Search timed out" }])),
      plainSearch(() => plainCalls++)
    )

    await expect(streamTorznabSearch({ query: "movie" }, () => undefined)).rejects.toThrow("Search timed out")
    expect(plainCalls).toBe(0)
  })
})
