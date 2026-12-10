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
import type { BulkActionCanRun, BulkActionPick } from "@/lib/bulk-actions"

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

  describe("Cancel scheduled delete", () => {
    const schedule = { seeding_time_seconds: 7 * 86400, ratio: 1, delete_files: false }
    const scheduledA = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef51", scheduled_delete: schedule })
    const scheduledB = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef52", scheduled_delete: schedule })
    const unscheduled = makeTorrent({ hash: "abcdef0123456789abcdef0123456789abcdef53" })

    function openMenuWith(options: {
      torrents: ReturnType<typeof makeTorrent>[]
      actionTarget?: ActionTarget
      scheduledDelete?: boolean
      onPick?: (pick: BulkActionPick) => void
    }) {
      const target: ActionTarget = options.actionTarget ?? {
        kind: "ticks",
        hashes: options.torrents.map(t => t.hash),
        count: options.torrents.length,
        previewTorrents: options.torrents,
      }
      const onPick = options.onPick ?? vi.fn<(pick: BulkActionPick) => void>()
      const canRun: BulkActionCanRun = (id, t) => canRunBulkAction(id, t, {
        instanceId: 1,
        isSwitching: false,
        scheduledDelete: options.scheduledDelete ?? false,
        pending: { setLocation: false, export: false },
      })
      render(
        <QueryClientProvider client={queryClient}>
          <BulkActionCategoriesContext.Provider value={mocks.categories}>
            <TorrentContextMenu
              instanceId={1}
              torrent={options.torrents[0]}
              isSelected={options.torrents.length > 1 || target.kind === "selectAll"}
              actionTarget={target}
              onPick={onPick}
              canRun={canRun}
            >
              <div>row</div>
            </TorrentContextMenu>
          </BulkActionCategoriesContext.Provider>
        </QueryClientProvider>
      )
      fireEvent.contextMenu(screen.getByText("row"))
      return { onPick }
    }

    it("hides Cancel scheduled delete while the Experimental feature is off", () => {
      openMenuWith({ torrents: [scheduledA], scheduledDelete: false })
      expect(screen.queryByRole("menuitem", { name: /^Cancel scheduled delete/ })).toBeNull()
    })

    it("hides Cancel scheduled delete when no loaded torrent has a schedule", () => {
      openMenuWith({ torrents: [unscheduled], scheduledDelete: true })
      expect(screen.queryByRole("menuitem", { name: /^Cancel scheduled delete/ })).toBeNull()
    })

    it("shows Cancel scheduled delete for one scheduled torrent and picks the cancel action", () => {
      const { onPick } = openMenuWith({ torrents: [scheduledA], scheduledDelete: true })
      const item = screen.getByRole("menuitem", { name: "Cancel scheduled delete" })
      fireEvent.click(item)
      expect(onPick).toHaveBeenCalledWith("torrent.cancel-scheduled-delete")
    })

    it("shows the count of scheduled torrents on a mixed selection", () => {
      openMenuWith({ torrents: [scheduledA, unscheduled, scheduledB], scheduledDelete: true })
      expect(screen.getByRole("menuitem", { name: "Cancel scheduled delete (2)" })).toBeTruthy()
    })

    it("shows (1) when one torrent in a multi-torrent selection is scheduled", () => {
      openMenuWith({ torrents: [scheduledA, unscheduled], scheduledDelete: true })
      expect(screen.getByRole("menuitem", { name: "Cancel scheduled delete (1)" })).toBeTruthy()
    })

    it("omits a partial count on Select all with unloaded rows", () => {
      openMenuWith({
        torrents: [scheduledA, scheduledB],
        actionTarget: {
          kind: "selectAll",
          selectAll: { filters: { status: [], excludeStatus: [], categories: [], excludeCategories: [], tags: [], excludeTags: [], trackers: [], excludeTrackers: [] }, search: "" },
          count: 50,
          previewTorrents: [scheduledA, scheduledB],
        },
        scheduledDelete: true,
      })
      expect(screen.getByRole("menuitem", { name: "Cancel scheduled delete" })).toBeTruthy()
    })
  })
})
