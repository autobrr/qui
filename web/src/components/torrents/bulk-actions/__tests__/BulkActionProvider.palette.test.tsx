/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useLayoutEffect } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    bulkAction: vi.fn(),
    getDeleteCrossSeeds: vi.fn(),
    getUnregisteredDeleteWarning: vi.fn(),
  },
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/components/command-palette/useDestinations", () => ({ useDestinations: () => [] }))
vi.mock("@/components/command-palette/useTorrentResults", () => {
  const results = { entries: [], noMatch: false }
  return { useTorrentResults: () => results }
})

import "@/i18n"

import { CommandPalette } from "@/components/command-palette/CommandPalette"
import { openCommandPalette } from "@/components/command-palette/open"
import { TooltipProvider } from "@/components/ui/tooltip"
import { LayoutRouteProvider, useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { TorrentSelectionProvider, useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import { api } from "@/lib/api"
import { resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import { LIST_FACTS } from "@/test/mockListFacts"
import { makeTorrent } from "@/test/mockTorrent"
import type { InstanceCapabilities } from "@/types"
import { BulkActionProvider } from "../BulkActionProvider"

const mockedApi = vi.mocked(api, true)
const HASHES = ["abcdef0123456789abcdef0123456789abcdef01", "1234567890abcdef1234567890abcdef12345678", "fedcba9876543210fedcba9876543210fedcba98"]

function TorrentList({ hashes }: { hashes: readonly string[] }) {
  const { setLayoutRouteState } = useLayoutRoute()
  const { publishSummary } = useTorrentSelectionContext()
  useLayoutEffect(() => {
    setLayoutRouteState({ showInstanceControls: true, instanceId: 1 })
    const previewTorrents = hashes.map(hash => makeTorrent({ hash, state: "uploading" }))
    publishSummary({ instanceId: 1, totalSize: 0, excludedSize: 0, listFacts: { ...LIST_FACTS, capabilities: { supportsRenameTorrent: true } as InstanceCapabilities }, actionTarget: { kind: "ticks", hashes: [...hashes], count: hashes.length, previewTorrents } })
  }, [hashes, publishSummary, setLayoutRouteState])
  return null
}

function renderList(hashes: readonly string[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <LayoutRouteProvider>
          <TorrentSelectionProvider>
            <BulkActionProvider>
              <TorrentList hashes={hashes} />
              <CommandPalette />
            </BulkActionProvider>
          </TorrentSelectionProvider>
        </LayoutRouteProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function search(text: string) {
  act(() => openCommandPalette())
  const field = screen.getByRole("combobox")
  fireEvent.change(field, { target: { value: text } })
  return field
}

function dialogTitle() {
  return document.body.querySelector("[role=\"dialog\"]:not([data-command-palette]) h2, [role=\"alertdialog\"] h2")?.textContent ?? null
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
  mockedApi.bulkAction.mockResolvedValue(undefined as never)
})

afterEach(() => {
  resetShortcutListenerForTests()
  vi.clearAllMocks()
})

describe("torrent actions from the command palette", () => {
  it("pauses the ticked torrents with the same request as the key", async () => {
    renderList(HASHES)
    fireEvent.keyDown(search("pau"), { key: "Enter" })

    await waitFor(() => expect(mockedApi.bulkAction).toHaveBeenCalledTimes(1))
    expect(mockedApi.bulkAction.mock.calls[0][1]).toMatchObject({ action: "pause", hashes: HASHES })
  })

  it.each([
    [1, ["Rename Torrent"]],
    [3, []],
  ])("with %i ticked, \"rename\" lists %j", async (count, names) => {
    renderList(HASHES.slice(0, count))
    search("rename")
    await waitFor(() => expect(screen.queryAllByRole("option").map(row => row.querySelector(".font-medium")?.textContent)).toEqual(names))
  })

  it("opens the delete dialog after the palette has left, and focus goes back to where it was", async () => {
    const opener = document.body.appendChild(document.createElement("button"))
    opener.focus()
    renderList(HASHES.slice(0, 1))
    fireEvent.keyDown(search("delete"), { key: "Enter" })

    await waitFor(() => expect(dialogTitle()).not.toBeNull())
    expect(document.querySelector("[data-command-palette]")).toBeNull()
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })
    await waitFor(() => expect(dialogTitle()).toBeNull())
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(document.activeElement).toBe(opener)
    opener.remove()
  })
})
