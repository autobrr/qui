/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, renderHook, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    bulkAction: vi.fn(),
    getDeleteCrossSeeds: vi.fn(),
    getUnregisteredDeleteWarning: vi.fn(),
    addCrossSeedBlocklist: vi.fn(),
    renameTorrent: vi.fn(),
    getTorrents: vi.fn(),
    exportTorrent: vi.fn(),
    getInstanceCapabilities: vi.fn(),
  },
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import "@/i18n"

import { TorrentManagementBar } from "@/components/torrents/TorrentManagementBar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { TorrentSelectionProvider, useTorrentSelectionContext, type TorrentSelectionSummary } from "@/contexts/TorrentSelectionContext"
import { instanceCapabilitiesQuery } from "@/hooks/useInstanceCapabilities"
import { api } from "@/lib/api"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import type { ActionTarget } from "@/lib/torrent-selection"
import { LIST_FACTS } from "@/test/mockListFacts"
import { makeTorrent } from "@/test/mockTorrent"
import type { InstanceCapabilities, Torrent } from "@/types"
import { BulkActionProvider } from "../BulkActionProvider"
import { useBulkActions } from "../bulk-actions-context"

const mockedApi = vi.mocked(api, true)
const INSTANCE_ID = 7
const HASH_A = "abcdef0123456789abcdef0123456789abcdef01"
const HASH_B = "1234567890abcdef1234567890abcdef12345678"

const ticks = (...hashes: string[]): ActionTarget => ({ kind: "ticks", hashes, count: hashes.length, previewTorrents: hashes.map(hash => makeTorrent({ hash })) })

function makeHarness() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <TorrentSelectionProvider>
          <BulkActionProvider>{children}</BulkActionProvider>
        </TorrentSelectionProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return { queryClient, wrapper }
}

function renderProvider(published: Partial<TorrentSelectionSummary> & { actionTarget: ActionTarget }) {
  const harness = makeHarness()
  const { result } = renderHook(() => {
    const { publishSummary } = useTorrentSelectionContext()
    return { ...useBulkActions(), publish: publishSummary }
  }, { wrapper: harness.wrapper })
  act(() => {
    result.current.publish({ instanceId: INSTANCE_ID, totalSize: 0, excludedSize: 0, ...published, listFacts: published.listFacts ?? LIST_FACTS })
  })
  return { ...harness, result }
}

beforeEach(() => {
  mockedApi.getInstanceCapabilities.mockResolvedValue({ supportsRenameTorrent: true, supportsSetComment: true, supportsTorrentExport: true } as InstanceCapabilities)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("BulkActionProvider canRun", () => {
  it("answers switching and ignores pick while a switch is in progress", () => {
    const target = ticks(HASH_A)
    const { result } = renderProvider({ actionTarget: target, listFacts: { ...LIST_FACTS, isSwitching: true } })
    expect(result.current.canRun("torrent.pause", target)).toEqual({ canRun: false, reason: "switching" })
    expect(result.current.canRun("torrent.rename", target)).toEqual({ canRun: false, reason: "switching" })
    act(() => result.current.pick("torrent.pause"))
    expect(mockedApi.bulkAction).not.toHaveBeenCalled()
  })

  it("reads capabilities for Unified targets across multiple instances", async () => {
    mockedApi.getInstanceCapabilities.mockImplementation(async (id: number) => ({ supportsSetComment: id === 3, supportsTorrentExport: true } as InstanceCapabilities))
    const twoInstances: ActionTarget = {
      kind: "ticks",
      hashes: [],
      targets: [{ instanceId: 3, hash: HASH_A }, { instanceId: 4, hash: HASH_B }],
      count: 2,
      previewTorrents: [{ ...makeTorrent({ hash: HASH_A }), instanceId: 3 } as Torrent, { ...makeTorrent({ hash: HASH_B }), instanceId: 4 } as Torrent],
    }
    const { result } = renderProvider({ instanceId: ALL_INSTANCES_ID, instanceIds: [3, 4], actionTarget: twoInstances })

    await waitFor(() => expect(result.current.canRun("torrent.export", twoInstances)).toEqual({ canRun: true }))
    expect(result.current.canRun("torrent.set-comment", twoInstances)).toEqual({ canRun: false, reason: "not-offered" })
    expect(result.current.canRun("torrent.rename", twoInstances)).toEqual({ canRun: false, reason: "not-offered" })
    expect(result.current.canRun("torrent.transfer", twoInstances)).toEqual({ canRun: false, reason: "not-offered" })

    const oneInstance: ActionTarget = { kind: "ticks", hashes: [], targets: [{ instanceId: 3, hash: HASH_A }], count: 1, previewTorrents: [{ ...makeTorrent({ hash: HASH_A }), instanceId: 3 } as Torrent] }
    expect(result.current.canRun("torrent.set-comment", oneInstance)).toEqual({ canRun: true })
    expect(result.current.canRun("torrent.transfer", oneInstance)).toEqual({ canRun: true })
  })

  it("loads capabilities for cross-instance targets on a single-instance page without extra single-instance fetches", async () => {
    const pageCaps = { supportsRenameTorrent: true, supportsSetComment: true, supportsTorrentExport: true } as InstanceCapabilities
    const pageTarget = ticks(HASH_A)
    const { result } = renderProvider({ actionTarget: pageTarget, listFacts: { ...LIST_FACTS, capabilities: pageCaps } })
    expect(result.current.canRun("torrent.export", pageTarget)).toEqual({ canRun: true })
    expect(mockedApi.getInstanceCapabilities).not.toHaveBeenCalled()

    const otherInstanceTarget: ActionTarget = {
      kind: "ticks",
      hashes: [],
      targets: [{ instanceId: 9, hash: HASH_B }],
      count: 1,
      previewTorrents: [{ ...makeTorrent({ hash: HASH_B }), instanceId: 9 } as Torrent],
    }
    act(() => {
      result.current.publish({
        instanceId: INSTANCE_ID,
        totalSize: 0,
        excludedSize: 0,
        actionTarget: otherInstanceTarget,
        listFacts: { ...LIST_FACTS, isCrossInstance: true, capabilities: pageCaps },
      })
    })

    await waitFor(() => expect(result.current.canRun("torrent.export", otherInstanceTarget)).toEqual({ canRun: true }))
    expect(result.current.canRun("torrent.set-comment", otherInstanceTarget)).toEqual({ canRun: true })
    expect(mockedApi.getInstanceCapabilities).toHaveBeenCalledTimes(1)
    expect(mockedApi.getInstanceCapabilities).toHaveBeenCalledWith(9)
  })

  it("marks only Set location as pending while a setLocation request is in flight", async () => {
    let settleLocation = () => {}
    mockedApi.bulkAction.mockReturnValueOnce(new Promise<void>(resolve => { settleLocation = resolve }))
    const target = ticks(HASH_A)
    const { result } = renderProvider({ actionTarget: target })

    act(() => result.current.pick("torrent.set-location"))
    const input = await screen.findByRole("textbox")
    const moveButton = screen.getByRole("button", { name: "Move 1 torrent" })
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "/data/moved")
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
    act(() => moveButton.click())

    await waitFor(() => expect(result.current.canRun("torrent.set-location", target)).toEqual({ canRun: false, reason: "pending" }))
    expect(result.current.canRun("torrent.pause", target)).toEqual({ canRun: true })

    act(() => settleLocation())
    await waitFor(() => expect(result.current.canRun("torrent.set-location", target)).toEqual({ canRun: true }))
  })
})

describe("TorrentManagementBar canRun", () => {
  function renderBar(isSwitching: boolean) {
    const target = ticks(HASH_A)
    const { wrapper, queryClient } = makeHarness()
    queryClient.setQueryData(instanceCapabilitiesQuery(INSTANCE_ID).queryKey, { supportsRenameTorrent: true, supportsSetComment: true, supportsTorrentExport: true } as InstanceCapabilities)
    function Publisher() {
      const { publishSummary } = useTorrentSelectionContext()
      return <button type="button" onClick={() => publishSummary({ instanceId: INSTANCE_ID, totalSize: 0, excludedSize: 0, actionTarget: target, listFacts: { ...LIST_FACTS, isSwitching } })}>publish</button>
    }
    render(<><Publisher /><TorrentManagementBar instanceId={INSTANCE_ID} actionTarget={target} /></>, { wrapper })
    act(() => screen.getByRole("button", { name: "publish" }).click())
  }

  it("enables its Bulk action buttons when ready", () => {
    renderBar(false)
    for (const name of ["Pause", "Set Location…", "Queue Priority", "Delete…"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(false)
    }
  })

  it("disables its Bulk action buttons during a switch", () => {
    renderBar(true)
    for (const name of ["Pause", "Set Location…", "Queue Priority", "Limits", "Delete…"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true)
    }
  })
})
