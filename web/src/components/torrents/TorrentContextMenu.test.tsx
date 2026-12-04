/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"
import { queryClient } from "@/lib/query-client"
import type { ActionTarget } from "@/lib/torrent-selection"
import { makeTorrent } from "@/test/mockTorrent"
import { BulkActionCategoriesContext } from "./bulk-actions/bulk-actions-context"
import { TorrentContextMenu } from "./TorrentContextMenu"

const mocks = vi.hoisted(() => ({
  copy: { copyNames: () => {}, copyHashes: () => {}, copyFullPaths: () => {}, copyMagnetLinks: () => {} },
  crossSeedFilter: { isFilteringCrossSeeds: false, filterCrossSeeds: () => {} },
  categories: { categories: {}, useSubcategories: false },
}))

vi.mock("@/hooks/useCrossSeedFilter", () => ({ useCrossSeedFilter: () => mocks.crossSeedFilter }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstancesSupport: () => false }))
vi.mock("./useTorrentCopyActions", () => ({ useTorrentCopyActions: () => mocks.copy }))
vi.mock("@/hooks/useUnregisteredDeleteWarning", () => ({ prefetchUnregisteredDeleteWarning: () => {} }))
vi.mock("@/hooks/useTorrentDetailTab", () => ({ prefetchTorrentDetailTab: () => {} }))

function openMenuFor(state: string) {
  const torrent = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef01", state, progress: 0.5 })
  const actionTarget: ActionTarget = { kind: "ticks", hashes: [torrent.hash], count: 1, previewTorrents: [torrent] }
  render(
    <QueryClientProvider client={queryClient}>
      <BulkActionCategoriesContext.Provider value={mocks.categories}>
        <TorrentContextMenu instanceId={1} torrent={torrent} isSelected={false} actionTarget={actionTarget} onPick={() => {}}>
          <div>row</div>
        </TorrentContextMenu>
      </BulkActionCategoriesContext.Provider>
    </QueryClientProvider>
  )
  fireEvent.contextMenu(screen.getByText("row"))
}

describe("TorrentContextMenu", () => {
  it.each(["error", "missingFiles"])("offers Resume for a torrent in the %s state", (state) => {
    openMenuFor(state)
    expect(screen.getByRole("menuitem", { name: /^Resume/ })).toBeTruthy()
  })
})
