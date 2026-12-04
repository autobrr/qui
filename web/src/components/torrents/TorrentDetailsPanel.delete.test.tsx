/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { makeTorrent } from "@/test/mockTorrent"
import { TorrentDetailsPanel } from "./TorrentDetailsPanel"

const mocks = vi.hoisted(() => ({
  tab: { data: undefined, isLoading: false, error: null },
  capabilities: { data: {} },
  matches: { matchingTorrents: [], isLoadingMatches: false, allInstances: [] },
  bulkAction: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))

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
  vi.clearAllMocks()
})

const torrentA = makeTorrent({ hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "First.Show.S01.1080p-GRP" })
const torrentB = makeTorrent({ hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "Second.Show.S02.1080p-GRP" })

it.each([
  { name: "closes the panel when the delete answers while it still shows the deleted torrent", shownWhenDone: torrentA, closes: true },
  { name: "keeps the panel open when the delete answers after the user picked another torrent", shownWhenDone: torrentB, closes: false },
])("$name", async ({ shownWhenDone, closes }) => {
  let answer = () => {}
  mocks.bulkAction.mockReturnValue(new Promise<void>(resolve => { answer = resolve }))
  const onClose = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const panel = (torrent: typeof torrentA) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentDetailsPanel instanceId={1} torrent={torrent} initialTab="crossseed" layout="horizontal" onClose={onClose} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(panel(torrentA))

  fireEvent.click(await screen.findByRole("button", { name: "delete current" }))
  fireEvent.click(await screen.findByRole("button", { name: /Delete/ }))
  await vi.waitFor(() => expect(mocks.bulkAction).toHaveBeenCalledWith(1, expect.objectContaining({ hashes: [torrentA.hash], action: "delete" })))
  rerender(panel(shownWhenDone))
  await act(async () => answer())

  await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalled())
  expect(onClose).toHaveBeenCalledTimes(closes ? 1 : 0)
})
