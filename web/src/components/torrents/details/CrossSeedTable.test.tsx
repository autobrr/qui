/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, renderHook, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
const trackerCustomizations = vi.hoisted(() => ({ data: [] as { id: number; displayName: string; domains: string[]; createdAt: string; updatedAt: string }[] }))
vi.mock("@/hooks/useTrackerCustomizations", () => ({ useTrackerCustomizations: () => trackerCustomizations }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => ({ data: {} }) }))

const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognitoState.on, () => {}] }))

import { CompactRow } from "@/components/torrents/table/CompactRow"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { CrossSeedTorrent } from "@/lib/cross-seed-utils"
import { type IncognitoView, useIncognito } from "@/lib/incognito"
import { makeTorrent } from "@/test/mockTorrent"
import type { Torrent } from "@/types"
import { CrossSeedTable } from "./CrossSeedTable"
import "@/i18n"

function renderCompactRow(torrent: Torrent, incognito: IncognitoView) {
  return render(
    <CompactRow
      torrent={torrent}
      rowId={torrent.hash}
      rowIndex={0}
      isSelected={false}
      isRowSelected={false}
      showCheckbox={false}
      onClick={vi.fn()}
      onContextMenu={vi.fn()}
      onPointerDown={vi.fn()}
      onCheckboxPointerDown={vi.fn()}
      onCheckboxChange={vi.fn()}
      incognito={incognito}
      speedUnit="bytes"
      supportsTrackerHealth={false}
      trackerIcons={undefined}
      trackerCustomizationLookup={new Map()}
      style={{}}
    />
  ).container.textContent ?? ""
}

function renderCrossSeedTable(matches: CrossSeedTorrent[], loadFailed = false) {
  return render(
    <TooltipProvider>
      <CrossSeedTable
        matches={matches}
        loading={false}
        loadFailed={loadFailed}
        selectedTorrents={new Set()}
        onToggleSelection={vi.fn()}
        onSelectAll={vi.fn()}
        onDeselectAll={vi.fn()}
        onDeleteMatches={vi.fn()}
        onDeleteCurrent={vi.fn()}
        instanceById={new Map()}
      />
    </TooltipProvider>
  )
}

describe("CrossSeedTable", () => {
  it("shows a failed lookup rather than no matches", () => {
    incognitoState.on = false
    renderCrossSeedTable([], true)

    expect(screen.getByText("crossSeedTable.loadFailed")).toBeTruthy()
    expect(screen.queryByText("crossSeedTable.noMatches")).toBeNull()
  })

  it("shows a torrent under the same fake name and tracker in its table row and as a cross-seed match in incognito mode", () => {
    incognitoState.on = true
    const other = makeTorrent({ hash: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c", name: "Other.Show.S01E01.720p-OTHERGRP", tracker: "https://other.planted.example/announce" })
    const torrent = makeTorrent({
      hash: "4c2a9e7b1d3f5a6c8e0b2d4f6a8c0e2b4d6f8a0c",
      name: "Cedar.Harbor.S02E05.1080p.WEB-DL-FAKEGRP",
      tracker: "https://tracker.planted.example/announce/secret",
      save_path: "/data/planted/tv",
    })
    const match: CrossSeedTorrent = { ...torrent, instanceId: 1, instanceName: "main", matchType: "release" }
    const fake = renderHook(() => useIncognito()).result.current

    renderCompactRow(other, fake)
    const row = renderCompactRow(torrent, fake)
    const fakeName = fake.torrentName(torrent)
    const fakeHost = fake.tracker("tracker.planted.example")
    const crossSeed = renderCrossSeedTable([match]).container.textContent ?? ""

    for (const shown of [row, crossSeed]) {
      expect(shown).toContain(fakeName)
      expect(shown).toContain(fakeHost)
      expect(shown).not.toContain("Cedar.Harbor")
      expect(shown).not.toContain("planted")
    }
  })

  it("shows no tracker customization name for a fake host in incognito mode", () => {
    incognitoState.on = true
    const torrent = makeTorrent({ hash: "7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b", name: "Birch.Valley.2023.1080p-PLANTGRP", tracker: "https://custom.planted.example/announce" })
    const match: CrossSeedTorrent = { ...torrent, instanceId: 1, instanceName: "main", matchType: "release" }
    const fakeHost = renderHook(() => useIncognito()).result.current.tracker("custom.planted.example")
    trackerCustomizations.data = [{ id: 1, displayName: "Planted Custom Name", domains: [fakeHost], createdAt: "", updatedAt: "" }]

    const shown = renderCrossSeedTable([match]).container.textContent ?? ""
    trackerCustomizations.data = []

    expect(shown).toContain(fakeHost)
    expect(shown).not.toContain("Planted Custom Name")
  })
})
