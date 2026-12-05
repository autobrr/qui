/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { useIncognito } from "@/lib/incognito"
import { makeTorrent } from "@/test/mockTorrent"
import { TorrentDetailsPanel } from "./TorrentDetailsPanel"

const mocks = vi.hoisted(() => ({
  incognito: { on: false },
  tab: { data: undefined, isLoading: false, error: null },
  capabilities: { data: {} },
  matches: { matchingTorrents: [], isLoadingMatches: false, allInstances: [] },
  bulkAction: vi.fn(async () => ({})),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [mocks.incognito.on, () => {}] }))
vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("@/hooks/useTorrentDetailTab", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useTorrentDetailTab")>(),
  useTorrentDetailTab: () => mocks.tab,
}))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => mocks.capabilities }))
vi.mock("@/lib/cross-seed-utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cross-seed-utils")>(),
  useLocalCrossSeedMatches: () => mocks.matches,
  isHardlinkManaged: () => false,
}))
vi.mock("@/lib/api", () => ({
  api: {
    getInstances: async () => [],
    bulkAction: mocks.bulkAction,
  },
}))
vi.mock("./details", () => ({
  GeneralTabHorizontal: () => null,
  CrossSeedTable: ({ onDeleteCurrent }: { onDeleteCurrent: () => void }) => <button type="button" onClick={onDeleteCurrent}>delete current</button>,
  PeersTable: () => null,
  TorrentFileTable: () => null,
  TrackerContextMenu: () => null,
  TrackersTable: () => null,
  WebSeedsTable: () => null,
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.incognito.on = false
})

it("names the fake torrent in the toast after a delete in incognito mode", async () => {
  mocks.incognito.on = true
  const torrent = makeTorrent({ hash: "c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00", name: "Planted.Show.S01.1080p-GRP" })
  const fakeName = renderHook(() => useIncognito()).result.current.torrentName(torrent)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentDetailsPanel instanceId={1} torrent={torrent} initialTab="crossseed" layout="horizontal" onClose={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  fireEvent.click(await screen.findByRole("button", { name: "delete current" }))
  fireEvent.click(await screen.findByRole("button", { name: /Delete/ }))

  await waitFor(() => expect(mocks.toast.success).toHaveBeenCalled())
  const shown = JSON.stringify(mocks.toast.success.mock.calls)
  expect(shown).not.toContain("Planted")
  expect(shown).toContain(fakeName)
})
