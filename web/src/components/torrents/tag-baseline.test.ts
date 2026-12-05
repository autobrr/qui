/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ActionTarget } from "@/lib/torrent-selection"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vitest"
import { tagBaselineQuery, tagSelectionRequest, warmTagBaseline } from "./tag-baseline"

const api = vi.hoisted(() => ({ getTorrentField: vi.fn(() => Promise.resolve({ values: ["alpha"], total: 2 })) }))
vi.mock("@/lib/api", () => ({ api }))

const filters = makeFilters()
const selectAll: ActionTarget = {
  kind: "selectAll",
  selectAll: { filters, search: "", excludeHashes: [] },
  count: 7500,
  previewTorrents: [makeTorrent({ hash: "h0" })],
}
const ticks: ActionTarget = { kind: "ticks", hashes: ["h0"], count: 1, previewTorrents: [makeTorrent({ hash: "h0" })] }

describe("warmTagBaseline", () => {
  it("reads the tags of a Select all selection into the key that the Set Tags dialog reads", async () => {
    api.getTorrentField.mockClear()
    const client = new QueryClient()
    warmTagBaseline(client, 1, selectAll)

    await vi.waitFor(() => expect(client.getQueryData(tagBaselineQuery(tagSelectionRequest(1, selectAll)).queryKey)).toEqual({ values: ["alpha"], total: 2 }))
    expect(api.getTorrentField).toHaveBeenCalledWith(1, "tags", expect.objectContaining({ selectAll: true, filters }))
  })

  it("reads nothing when every picked row is loaded", () => {
    api.getTorrentField.mockClear()
    warmTagBaseline(new QueryClient(), 1, ticks)

    expect(api.getTorrentField).not.toHaveBeenCalled()
  })

  it("reads nothing without an instance", () => {
    api.getTorrentField.mockClear()
    warmTagBaseline(new QueryClient(), -1, selectAll)

    expect(api.getTorrentField).not.toHaveBeenCalled()
  })
})
