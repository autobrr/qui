/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import i18n from "@/i18n"
import { planted, plantedValuesIn } from "@/test/planted"
import type { CrossSeedSearchDecisionTrace } from "@/types"
import { cleanup, fireEvent, render as renderBare, screen } from "@testing-library/react"
import type { ReactElement } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { afterEach, expect, it, vi } from "vitest"
import { CrossSeedDialog, type CrossSeedDialogProps } from "./CrossSeedDialog"

const render = (ui: ReactElement) => renderBare(ui, { wrapper: TooltipProvider })

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [true, () => {}] }))

afterEach(cleanup)

const noop = () => {}

const trace: CrossSeedSearchDecisionTrace = {
  sourceSize: 1, tolerancePercent: 2, totalResults: 3, sizeFiltered: 1, releaseFiltered: 0,
  lateContentFiltered: 0, duplicateFiltered: 0, finalMatches: 1,
  rejectionCounts: { "size mismatch": 1 },
  rejectedCandidates: [{ indexer: planted.indexer, indexerId: 1, title: planted.name, size: 2, reason: "size mismatch" }],
  indexers: [
    { indexerId: 1, status: "searched", candidates: 2 },
    { indexerId: 2, status: "error", detail: planted.message, candidates: 0 },
  ],
}
const result = {
  indexer: planted.indexer, indexerId: 1, title: planted.name, infoHashV1: planted.hash, size: 1, seeders: 1, leechers: 0,
  categoryId: 5000, categoryName: "TV", publishDate: "", matchReason: "group PLANTGRP", downloadUrl: "u", infoUrl: "http://127.0.0.1/details", guid: "g", downloadVolumeFactor: 1, uploadVolumeFactor: 1, matchScore: 1,
}
const props: CrossSeedDialogProps = {
  open: true, onOpenChange: noop, torrent: null,
  sourceTorrent: { name: planted.name, hash: planted.hash, category: planted.category },
  results: [result], selectedKeys: new Set<string>(), selectionCount: 0,
  isLoading: false, isSubmitting: false, error: null,
  applyOutcomes: new Map([["g", {
    indexer: planted.indexer, title: planted.name, infoHash: planted.hash, success: false, error: planted.message,
    instanceResults: [{ instanceId: 1, instanceName: "lib", success: false, status: "failed", class: "failed", message: planted.message }],
  }]]),
  indexerOptions: [{ id: 1, name: planted.indexer }, { id: 2, name: `${planted.indexer}Two` }],
  alreadySeededIndexers: [{ id: 3, name: `${planted.indexer}Three` }],
  unsupportedIndexers: [{ id: 4, name: `${planted.indexer}Four` }],
  indexerMode: "all", selectedIndexerIds: [], indexerNameMap: { 1: planted.indexer, 2: `${planted.indexer}Two` },
  onToggleIndexer: noop, onSetAllIndexers: noop, outcomesStale: false, onScopeSearch: noop, getResultKey: () => "g",
  onToggleSelection: noop, onSelectAll: noop, onClearSelection: noop, onRetry: noop, onClose: noop, onApply: noop,
  useTag: false, onUseTagChange: noop, tagName: "", onTagNameChange: noop, startPaused: false,
  onStartPausedChange: noop, hasSearched: true, decisionTrace: trace,
  gazelleEntries: [{ site: "planted.example.invalid", name: `${planted.indexer}Five`, shortName: "P5", indexerId: -1, status: "failed", reason: "error", detail: planted.message }],
  gazelleLookups: [{ site: "planted.example.invalid", name: `${planted.indexer}Five`, shortName: "P5", indexerId: -1, status: "failed", reason: "error", detail: planted.message }],
  selectableGazelleIds: [-1],
}

it("shows no planted torrent name, hash, category, indexer, release group or failure message in incognito mode", () => {
  render(<CrossSeedDialog {...props} />)

  fireEvent.click(screen.getByText(i18n.t("torrents:crossSeedDialog.scope.change")))
  fireEvent.click(screen.getByText(i18n.t("torrents:crossSeedDialog.trace.title")))

  expect(screen.getByText(i18n.t("torrents:crossSeedDialog.trace.rejectionsHeading"))).toBeTruthy()
  expect(plantedValuesIn(document.body.textContent)).toEqual([])
  expect(document.body.textContent).not.toContain("PLANTGRP")
  const labels = [...document.querySelectorAll("[aria-label]")].map(element => element.getAttribute("aria-label")).join(" ")
  expect(plantedValuesIn(labels)).toEqual([])
})

it("hides a search error that names the source torrent in incognito mode", () => {
  render(<CrossSeedDialog {...props} results={[]} hasSearched={false} error={`torrent not found: torrent ${planted.hash} not found in instance 1`} />)

  expect(screen.getByText(i18n.t("transfers:incognitoHidden"))).toBeTruthy()
  expect(plantedValuesIn(document.body.textContent)).toEqual([])
})
