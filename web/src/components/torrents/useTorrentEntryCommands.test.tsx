/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { useTorrentListController } from "@/hooks/useTorrentListController"
import { _resetClientSettingsForTests, seedAndMarkReady, writeClientSetting } from "@/lib/client-settings"
import { shortcutSettingKey } from "@/lib/shortcuts/effective-set"
import { attachShortcutListener, resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import { buildActionTarget, EMPTY_SELECTION, type TorrentSelectionState } from "@/lib/torrent-selection"
import { makeFilters } from "@/test/mockFilters"
import { usePersistedFilters } from "@/hooks/usePersistedFilters"
import { api } from "@/lib/api"
import { HYBRID_ID, HYBRID_V1, HYBRID_V2, LEGACY_ID, hybridTorrent, legacyTorrent } from "@/test/identifierTorrents"
import { makeTorrent } from "@/test/mockTorrent"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useTorrentEntryCommands } from "./useTorrentEntryCommands"

const listFacts = { isSwitching: false, isCrossInstance: false, sortField: "name", sortOrder: "asc" } as const
const source = makeTorrent({ hash: "a".repeat(40) })
const match = { ...makeTorrent({ hash: "b".repeat(40), progress: 1 }), instanceId: 1, instanceName: "Local", savePath: "", contentPath: "", matchType: "name" } as const
const status = { status: ["seeding"], excludeStatus: ["paused"] }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem("qui-filters-global", JSON.stringify(status))
})

function useList(instanceId: number) {
  const [filters, onFilterChange] = usePersistedFilters(instanceId)
  const commands = useTorrentEntryCommands({
    instanceId, onFilterChange, listFacts,
    actionTarget: { kind: "ticks", hashes: [source.hash], count: 1, previewTorrents: [source] },
  })
  return { filters, filter: commands()["torrent.filter-cross-seeds"] }
}

function pendingMatches() {
  type Matches = Awaited<ReturnType<typeof api.getLocalCrossSeedMatches>>
  let resolve: (matches: Matches) => void = () => {}
  const promise = new Promise<Matches>(done => { resolve = done })
  return { promise, resolve }
}

it("lets the new instance filter while the old request finishes", async () => {
  const first = pendingMatches()
  const second = pendingMatches()
  vi.spyOn(api, "getLocalCrossSeedMatches").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const { result, rerender } = renderHook(useList, { initialProps: 1 })
  act(() => { result.current.filter.run() })
  rerender(2)
  expect(result.current.filter.canRun()).toBe(true)
  act(() => { result.current.filter.run() })
  await act(async () => first.resolve([match]))
  expect(result.current.filters).toMatchObject(status)
  expect(result.current.filter.canRun()).toBe(false)
  await act(async () => second.resolve([{ ...match, instanceId: 2 }]))
  expect(result.current.filters).toMatchObject({ status: [], excludeStatus: [], expr: `Hash == "${match.hash}" || Hash == "${source.hash}"` })
  expect(result.current.filter.canRun()).toBe(true)
})

it("keeps the shared status when leaving the list before matches arrive", async () => {
  vi.spyOn(api, "getLocalCrossSeedMatches").mockResolvedValueOnce([match])
  const list = renderHook(useList, { initialProps: 1 })
  act(() => { list.result.current.filter.run() })
  list.unmount()
  await act(async () => {})
  const { result } = renderHook(() => usePersistedFilters(2))
  expect(result.current[0]).toMatchObject(status)
})

const rows = Array.from({ length: 300 }, (_, i) => makeTorrent({ hash: i.toString(16).padStart(40, "0") }))
const selection: TorrentSelectionState = { ...EMPTY_SELECTION, isAllSelected: true, excluded: new Set(rows.map(row => row.hash)) }

vi.mock("@/hooks/useTorrentsList", () => ({
  TORRENT_STREAM_POLL_INTERVAL_SECONDS: 2,
  useTorrentsList: () => ({ torrents: rows, totalCount: 301, nextPage: 1, isCrossInstanceEndpoint: false }),
}))

afterEach(() => {
  resetShortcutListenerForTests()
  _resetClientSettingsForTests()
})

function renderSelection(command: string) {
  const client = new QueryClient()
  const filters = makeFilters()
  const open = vi.fn()
  seedAndMarkReady({})
  writeClientSetting(shortcutSettingKey(command), { added: ["v"], removed: [] })
  const view = renderHook((current: TorrentSelectionState) => {
    const { listKey, findUnloadedTorrent } = useTorrentListController({ instanceId: 1, search: "", filters, sort: "name", order: "asc" })
    const scope = { instanceId: 1, filters, search: "", columnFilters: null, isCrossInstance: false }
    const actionTarget = buildActionTarget(current, scope, { loaded: rows, ticked: [], totalCount: 301 })
    return useTorrentEntryCommands({
      instanceId: 1, actionTarget, listFacts, lookup: { listKey, excluded: current.excluded, findUnloadedTorrent },
      onTorrentSelect: open, onCrossSeedSearch: open, onManualCrossSeed: open, canCrossSeedSearch: true,
    })
  }, {
    initialProps: selection,
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  })
  const detach = attachShortcutListener({ getPlatform: () => "other", getOnTorrentList: () => true })
  const event = new KeyboardEvent("keydown", { key: "v", code: "KeyV", bubbles: true, cancelable: true })
  act(() => { document.body.dispatchEvent(event) })
  detach()
  expect(event.defaultPrevented).toBe(true)
  return { ...view, open }
}

it.each(["torrent.view-details", "torrent.search-cross-seeds", "torrent.manual-cross-seed"])("runs %s on the one unloaded row left after exclusions", async command => {
  const next = vi.spyOn(api, "getTorrents").mockResolvedValueOnce({ torrents: [match], total: 301 })
  const { open } = renderSelection(command)
  await act(async () => {})
  expect(open).toHaveBeenCalledExactlyOnceWith(match)
  expect(next).toHaveBeenCalledExactlyOnceWith(1, expect.objectContaining({ page: 1, limit: 300 }), expect.any(AbortSignal))
})

it("drops a pending shortcut when the selection changes", async () => {
  vi.spyOn(api, "getTorrents").mockResolvedValueOnce({ torrents: [match], total: 301 })
  const { open, rerender } = renderSelection("torrent.view-details")
  rerender(EMPTY_SELECTION)
  await act(async () => {})
  expect(open).not.toHaveBeenCalled()
})

it("keeps manual cross-seeding disabled when the missing row is incomplete", async () => {
  vi.spyOn(api, "getTorrents").mockResolvedValueOnce({ torrents: [makeTorrent({ progress: 0.6 })], total: 301 })
  const { open } = renderSelection("torrent.manual-cross-seed")
  await act(async () => {})
  expect(open).not.toHaveBeenCalled()
})

it.each([
  ["torrent.copy-hash", hybridTorrent, HYBRID_V1],
  ["torrent.copy-infohash-v2", hybridTorrent, HYBRID_V2],
  ["torrent.copy-qbittorrent-id", hybridTorrent, HYBRID_ID],
  ["torrent.copy-hash", legacyTorrent, LEGACY_ID],
  ["torrent.copy-infohash-v2", legacyTorrent, undefined],
] as const)("copies only the identifier that the key of %s names", (command, torrent, expected) => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal("isSecureContext", true)
  vi.stubGlobal("navigator", { userAgent: navigator.userAgent, platform: navigator.platform, clipboard: { writeText } })
  seedAndMarkReady({})
  writeClientSetting(shortcutSettingKey(command), { added: ["v"], removed: [] })
  renderHook(() => useTorrentEntryCommands({
    instanceId: 1, listFacts, actionTarget: { kind: "ticks", hashes: [torrent.hash], count: 1, previewTorrents: [torrent] },
  }))
  const detach = attachShortcutListener({ getPlatform: () => "other", getOnTorrentList: () => true })
  act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "v", code: "KeyV", bubbles: true, cancelable: true })) })
  detach()
  vi.unstubAllGlobals()
  expect(writeText.mock.calls).toEqual(expected ? [[expected]] : [])
})
