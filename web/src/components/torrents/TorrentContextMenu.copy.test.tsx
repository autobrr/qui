/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { api } from "@/lib/api"
import { queryClient } from "@/lib/query-client"
import type { ActionTarget } from "@/lib/torrent-selection"
import { HYBRID_ID, HYBRID_V2, IDENTIFIER_MATRIX, LEGACY_ID, PLAIN_V1, hybridTorrent, legacyTorrent, v1Torrent, v2Torrent } from "@/test/identifierTorrents"
import { makeFilters } from "@/test/mockFilters"
import type { Torrent } from "@/types"
import { TorrentContextMenu } from "./TorrentContextMenu"
import { useTorrentEntryCommands } from "./useTorrentEntryCommands"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn(() => 7), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/hooks/useUnregisteredDeleteWarning", () => ({ prefetchUnregisteredDeleteWarning: () => {} }))
vi.mock("@/hooks/useTorrentDetailTab", () => ({ prefetchTorrentDetailTab: () => {} }))

const writeText = vi.fn(async () => {})

beforeEach(() => {
  vi.stubGlobal("isSecureContext", true)
  vi.stubGlobal("navigator", { userAgent: navigator.userAgent, platform: navigator.platform, clipboard: { writeText } })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function ticks(torrents: Torrent[], count = torrents.length): ActionTarget {
  return { kind: "ticks", hashes: torrents.map(torrent => torrent.hash), count, previewTorrents: torrents }
}

function selectAll(torrents: Torrent[], count: number): ActionTarget {
  return { kind: "selectAll", selectAll: { filters: makeFilters(), search: "" }, count, previewTorrents: torrents }
}

function openCopyMenu(actionTarget: ActionTarget, row: Torrent = actionTarget.previewTorrents[0]) {
  const commandsFor = renderHook(() => useTorrentEntryCommands({
    instanceId: 1, actionTarget, readOnly: actionTarget.count === 0,
    listFacts: { isSwitching: false, isCrossInstance: false, sortField: "name", sortOrder: "asc" },
  })).result.current
  render(
    <QueryClientProvider client={queryClient}>
      <TorrentContextMenu
        instanceId={1}
        readOnly
        commandsFor={commandsFor}
        torrent={row}
        isSelected
        actionTarget={actionTarget}
        onPick={() => {}}
        canRun={() => ({ canRun: true })}
      >
        <div>row</div>
      </TorrentContextMenu>
    </QueryClientProvider>
  )
  fireEvent.contextMenu(screen.getByText("row"))
}

const item = (name: string) => screen.getByRole("menuitem", { name })

describe("copying an identifier from the menu", () => {
  describe.each(IDENTIFIER_MATRIX)("of a $format torrent", ({ torrent, v1, v2, id }) => {
    it.each([
      ["Copy Info Hash v1", v1],
      ["Copy Info Hash v2", v2],
      ["Copy Torrent ID (qBittorrent)", id],
    ])("%s", async (label, expected) => {
      openCopyMenu(ticks([torrent]))
      expect(item(label).getAttribute("aria-disabled")).toBe(expected ? null : "true")
      fireEvent.click(item(label))
      if (expected) expect(writeText).toHaveBeenCalledExactlyOnceWith(expected)
      else expect(writeText).not.toHaveBeenCalled()
    })
  })

  it("follows the right-clicked row of a read-only list", () => {
    openCopyMenu({ kind: "ticks", hashes: [], count: 0, previewTorrents: [] }, hybridTorrent)
    fireEvent.click(item("Copy Torrent ID (qBittorrent)"))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(HYBRID_ID)
  })

  it.each([
    [[hybridTorrent, hybridTorrent, legacyTorrent, v1Torrent], `${HYBRID_V2}\n${HYBRID_V2}`, "Copied 2 v2 infohashes. 2 torrents have no v2 infohash."],
    [[hybridTorrent, legacyTorrent], HYBRID_V2, "Copied 1 v2 infohash. 1 torrent has no v2 infohash."],
    [[hybridTorrent], HYBRID_V2, "Copied 1 v2 infohash."],
  ])("reports what a loaded selection lacked", async (torrents, text, message) => {
    openCopyMenu(ticks(torrents))
    fireEvent.click(item("Copy Info Hash v2"))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message, expect.anything()))
  })

  it("names the v1 infohash and the Torrent ID (qBittorrent) in their own messages", async () => {
    openCopyMenu(ticks([v1Torrent, v2Torrent]))
    fireEvent.click(item("Copy Info Hash v1"))
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith("Copied 1 v1 infohash. 1 torrent has no v1 infohash.", expect.anything()))
    cleanup()
    openCopyMenu(ticks([v1Torrent, legacyTorrent]))
    fireEvent.click(item("Copy Torrent ID (qBittorrent)"))
    expect(writeText).toHaveBeenLastCalledWith(`${PLAIN_V1}\n${LEGACY_ID}`)
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith("Copied 2 torrent IDs (qBittorrent).", expect.anything()))
  })

  it("counts from the resolved selection when rows are unloaded", async () => {
    const values = Array.from({ length: 40 }, (_, i) => i.toString(16).padStart(64, "0"))
    const field = vi.spyOn(api, "getTorrentField").mockResolvedValue({ values, total: 40, skipped: 55 })
    openCopyMenu(selectAll([legacyTorrent], 100))
    fireEvent.click(item("Copy Info Hash v2"))
    await waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(values.join("\n")))
    expect(field).toHaveBeenCalledExactlyOnceWith(1, "infohash_v2", expect.objectContaining({ sort: "name", order: "asc" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Copied 40 v2 infohashes. 55 torrents have no v2 infohash.", { id: 7 }))
  })

  it.each([
    ["Copy Info Hash v1", "No v1 infohash available."],
    ["Copy Info Hash v2", "No v2 infohash available."],
    ["Copy Torrent ID (qBittorrent)", "No torrent ID available for qBittorrent."],
  ])("leaves the clipboard alone when %s resolves nothing", async (label, message) => {
    vi.spyOn(api, "getTorrentField").mockResolvedValue({ values: [], total: 0, skipped: 3 })
    openCopyMenu(selectAll([v1Torrent], 3))
    fireEvent.click(item(label))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message, { id: 7 }))
    expect(writeText).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("leaves the clipboard alone when an instance does not answer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(api, "getTorrentField").mockRejectedValue(new Error("unavailable"))
    openCopyMenu(selectAll([v1Torrent], 3))
    fireEvent.click(item("Copy Torrent ID (qBittorrent)"))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to fetch torrent hashes", { id: 7 }))
    expect(writeText).not.toHaveBeenCalled()
  })

  it("reports a refused clipboard write instead of a copy", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    writeText.mockRejectedValueOnce(new Error("denied"))
    document.execCommand = vi.fn(() => false)
    openCopyMenu(ticks([hybridTorrent, legacyTorrent]))
    fireEvent.click(item("Copy Info Hash v2"))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed to copy to clipboard", expect.anything()))
    expect(toast.success).not.toHaveBeenCalled()
  })
})
