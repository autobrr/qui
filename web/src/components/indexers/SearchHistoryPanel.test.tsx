/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"
import { formatISOTimestamp, formatTimeOnly } from "@/lib/dateTimeUtils"
import type { IndexerWait, SearchHistoryEntry } from "@/types"

const until = "2026-12-01T12:00:00.000Z"

function entry(id: number, indexerName: string, wait: IndexerWait): SearchHistoryEntry {
  return {
    id, jobId: id, taskId: id, indexerId: id, indexerName, priority: "interactive", status: "rate_limited", resultCount: 0,
    startedAt: until, completedAt: until, durationMs: 0, errorMessage: `go error text ${id}`, wait,
  }
}

const mocks = vi.hoisted(() => ({
  query: { data: undefined as { entries: SearchHistoryEntry[]; total: number; source: string } | undefined, isLoading: false, isError: false, error: null, isFetching: false, status: "success" },
  formatters: {
    formatISOTimestamp: (iso: string) => formatISOTimestamp(iso, { timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }),
    formatTimeOnly: (ts: number, includeSeconds?: boolean) => formatTimeOnly(ts, { timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }, includeSeconds),
  },
}))

vi.mock("@/hooks/useSearchHistory", () => ({ useSearchHistory: () => mocks.query }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({ useDateTimeFormatters: () => mocks.formatters }))

import { SearchHistoryPanel } from "./SearchHistoryPanel"

describe("SearchHistoryPanel", () => {
  it("names the wait that refused each search", () => {
    mocks.query.data = {
      entries: [
        entry(1, "Alder", { kind: "prowlarr_unavailable", until }),
        entry(2, "Birch", { kind: "prowlarr_query_limit", until }),
        entry(3, "Cedar", { kind: "rate_limit", until }),
      ],
      total: 3,
      source: "memory",
    }
    render(<SearchHistoryPanel />)

    expect(screen.getByText("Unavailable in Prowlarr until 2026-12-01 12:00")).toBeTruthy()
    expect(screen.getByText("Prowlarr query limit reached")).toBeTruthy()
    expect(screen.getAllByText("Rate limited").some(label => !label.closest("[role=tab]"))).toBe(true)
    expect(screen.queryByText("go error text 1")).toBeNull()
    expect(screen.getByText("go error text 3")).toBeTruthy()
  })
})
