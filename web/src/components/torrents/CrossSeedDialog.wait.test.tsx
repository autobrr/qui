/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import "@/i18n"
import { formatISOTimestamp } from "@/lib/dateTimeUtils"
import type { CrossSeedSearchDecisionTrace } from "@/types"
import { render } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { CrossSeedDialog, type CrossSeedDialogProps } from "./CrossSeedDialog"

const mocks = vi.hoisted(() => ({
  formatters: { formatISOTimestamp: (iso: string) => formatISOTimestamp(iso, { timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }) },
}))

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({ useDateTimeFormatters: () => mocks.formatters }))

const noop = () => {}
const until = "2026-12-01T12:00:00.000Z"

const trace: CrossSeedSearchDecisionTrace = {
  sourceSize: 0, tolerancePercent: 0, totalResults: 0, sizeFiltered: 0, releaseFiltered: 0,
  lateContentFiltered: 0, duplicateFiltered: 0, finalMatches: 0,
  indexers: [
    { indexerId: 1, status: "error", detail: "go error text 1", wait: { kind: "prowlarr_unavailable", until }, candidates: 0 },
    { indexerId: 2, status: "error", detail: "go error text 2", wait: { kind: "prowlarr_query_limit", until }, candidates: 0 },
    { indexerId: 3, status: "error", detail: "go error text 3", wait: { kind: "rate_limit", until }, candidates: 0 },
  ],
}

const props: CrossSeedDialogProps = {
  open: true, onOpenChange: noop, torrent: null, sourceTorrent: { name: "src", hash: "h" }, results: [], selectedKeys: new Set<string>(), selectionCount: 0,
  isLoading: false, isSubmitting: false, error: null, applyOutcomes: new Map(),
  indexerOptions: [{ id: 1, name: "Alder" }, { id: 2, name: "Birch" }, { id: 3, name: "Cedar" }],
  alreadySeededIndexers: [], unsupportedIndexers: [],
  indexerMode: "all", selectedIndexerIds: [], indexerNameMap: { 1: "Alder", 2: "Birch", 3: "Cedar" },
  onToggleIndexer: noop, onSetAllIndexers: noop, outcomesStale: false, onScopeSearch: noop, getResultKey: () => "",
  onToggleSelection: noop, onSelectAll: noop, onClearSelection: noop, onRetry: noop, onClose: noop, onApply: noop,
  useTag: false, onUseTagChange: noop, tagName: "", onTagNameChange: noop, startPaused: false,
  onStartPausedChange: noop, hasSearched: true, decisionTrace: trace, gazelleEntries: [], selectableGazelleIds: [],
}

it("names the wait of each indexer in the Search breakdown", () => {
  render(<CrossSeedDialog {...props} />)

  const text = document.body.textContent
  expect(text).toContain("Alder: error (Unavailable in Prowlarr until 2026-12-01 12:00)")
  expect(text).toContain("Birch: error (Prowlarr query limit reached)")
  expect(text).toContain("Cedar: error (go error text 3)")
})
