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
import { canRunBulkAction, type BulkActionCanRunContext } from "./bulk-actions/bulk-action-availability"
import { BulkActionCategoriesContext } from "./bulk-actions/bulk-actions-context"
import { TorrentContextMenu } from "./TorrentContextMenu"
import type { BulkActionCanRun } from "@/lib/bulk-actions"

const mocks = vi.hoisted(() => ({
  copy: { copyNames: () => {}, copyHashes: () => {}, copyFullPaths: () => {}, copyMagnetLinks: () => {} },
  crossSeedFilter: { isFilteringCrossSeeds: false, filterCrossSeeds: () => {} },
  categories: { categories: {}, useSubcategories: false },
}))

vi.mock("@/hooks/useCrossSeedFilter", () => ({ useCrossSeedFilter: () => mocks.crossSeedFilter }))
vi.mock("./useTorrentCopyActions", () => ({ useTorrentCopyActions: () => mocks.copy }))
vi.mock("@/hooks/useUnregisteredDeleteWarning", () => ({ prefetchUnregisteredDeleteWarning: () => {} }))
vi.mock("@/hooks/useTorrentDetailTab", () => ({ prefetchTorrentDetailTab: () => {} }))

function openMenuFor(state: string, canRunOverride?: BulkActionCanRun, contextOverrides: Partial<BulkActionCanRunContext> = {}) {
  const torrent = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef01", state, progress: 0.5 })
  const actionTarget: ActionTarget = { kind: "ticks", hashes: [torrent.hash], count: 1, previewTorrents: [torrent] }
  const canRun: BulkActionCanRun = canRunOverride ?? ((id, target) => canRunBulkAction(id, target, {
    instanceId: 1,
    isSwitching: false,
    pending: { setLocation: false, export: false },
    ...contextOverrides,
  }))
  render(
    <QueryClientProvider client={queryClient}>
      <BulkActionCategoriesContext.Provider value={mocks.categories}>
        <TorrentContextMenu instanceId={1} torrent={torrent} isSelected={false} actionTarget={actionTarget} onPick={() => {}} canRun={canRun}>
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

  it("disables Bulk actions and Queue submenu during a switch", () => {
    openMenuFor("uploading", undefined, { isSwitching: true })
    expect(screen.getByRole("menuitem", { name: /^Pause/ }).getAttribute("aria-disabled")).toBe("true")
    expect(screen.getByRole("menuitem", { name: /^Queue/ }).getAttribute("aria-disabled")).toBe("true")
    expect(screen.getByRole("menuitem", { name: /^Delete/ }).getAttribute("aria-disabled")).toBe("true")
  })

  it("disables Set Location and Export when pending, and hides Transfer/Share when not offered", () => {
    openMenuFor("uploading", (id) => {
      if (id === "torrent.set-location" || id === "torrent.export") return { canRun: false, reason: "pending" }
      if (id === "torrent.transfer" || id === "torrent.share") return { canRun: false, reason: "not-offered" }
      return { canRun: true }
    })
    expect(screen.getByRole("menuitem", { name: /^Set Location/ }).getAttribute("aria-disabled")).toBe("true")
    expect(screen.getByRole("menuitem", { name: /^Export/ }).getAttribute("aria-disabled")).toBe("true")
    expect(screen.queryByRole("menuitem", { name: /^Transfer/ })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: /^Share/ })).toBeNull()
  })
})
