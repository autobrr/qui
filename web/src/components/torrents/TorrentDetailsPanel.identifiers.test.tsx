/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { useIncognito } from "@/lib/incognito"
import { propertiesFromRow } from "@/hooks/useTorrentDetailTab"
import { HYBRID_ID, HYBRID_V1, HYBRID_V2, IDENTIFIER_MATRIX, PURE_V2, PURE_V2_ID, hybridTorrent, v2Torrent } from "@/test/identifierTorrents"
import type { Torrent, TorrentProperties } from "@/types"
import { TorrentDetailsPanel } from "./TorrentDetailsPanel"

const mocks = vi.hoisted(() => ({
  incognito: { on: false },
  tab: { data: undefined as unknown, isLoading: false, error: null },
  capabilities: { data: {} },
  matches: { matchingTorrents: [], isLoadingMatches: false, allInstances: [] },
}))

vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [mocks.incognito.on, () => {}] }))
vi.mock("@/hooks/useTorrentDetailTab", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/useTorrentDetailTab")>(),
  useTorrentDetailTab: (_instanceId: number, _hash: string, tab: string) => tab === "general" ? mocks.tab : { data: undefined, isLoading: false, error: null },
}))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => mocks.capabilities }))
vi.mock("@/lib/cross-seed-utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cross-seed-utils")>(),
  useLocalCrossSeedMatches: () => mocks.matches,
  isHardlinkManaged: () => false,
}))
vi.mock("@/lib/api", () => ({ api: { getInstances: async () => [] } }))

const writeText = vi.fn(async () => {})

beforeEach(() => {
  vi.stubGlobal("isSecureContext", true)
  vi.stubGlobal("navigator", { userAgent: navigator.userAgent, platform: navigator.platform, clipboard: { writeText } })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  mocks.incognito.on = false
  mocks.tab.data = undefined
})

function renderGeneral(torrent: Torrent, layout: "horizontal" | "mobile", properties?: Partial<TorrentProperties>) {
  mocks.tab.data = properties && { row: null, properties: { ...propertiesFromRow(torrent), ...properties } }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TorrentDetailsPanel instanceId={1} torrent={torrent} initialTab="general" layout={layout} onClose={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function copied(label: string) {
  const button = screen.queryByRole("button", { name: `Copy ${label}` })
  if (!button) return ""
  writeText.mockClear()
  fireEvent.click(button)
  return (writeText.mock.calls as unknown[][])[0]?.[0]
}

describe.each(["horizontal", "mobile"] as const)("identifiers in General on the %s layout", (layout) => {
  it.each(IDENTIFIER_MATRIX)("shows and copies those of a $format torrent", ({ torrent, v1, v2, id }) => {
    renderGeneral(torrent, layout)
    expect(copied("Info Hash v1")).toBe(v1)
    expect(copied("Info Hash v2")).toBe(v2)
    expect(copied("Torrent ID (qBittorrent)")).toBe(id)
    for (const value of [v1, v2, id].filter(Boolean)) expect(screen.getAllByText(value).length).toBeGreaterThan(0)
  })

  it("does not take the ID for v1 when only the properties know the v2 infohash", () => {
    renderGeneral({ ...v2Torrent, infohash_v2: "" }, layout, { infohash_v2: PURE_V2 })
    expect(copied("Info Hash v1")).toBe("")
    expect(copied("Info Hash v2")).toBe(PURE_V2)
    expect(copied("Torrent ID (qBittorrent)")).toBe(PURE_V2_ID)
  })

  it("takes the explicit values from the list row when the properties lack them", () => {
    renderGeneral(hybridTorrent, layout, { hash: "", infohash_v1: "", infohash_v2: "" })
    expect(copied("Info Hash v1")).toBe(HYBRID_V1)
    expect(copied("Info Hash v2")).toBe(HYBRID_V2)
    expect(copied("Torrent ID (qBittorrent)")).toBe(HYBRID_ID)
  })

  it("masks the ID in incognito mode and copies the real one", () => {
    mocks.incognito.on = true
    const fake = renderHook(() => useIncognito()).result.current.hash(HYBRID_ID)
    const { container } = renderGeneral(hybridTorrent, layout)
    expect(screen.getByText(fake)).toBeTruthy()
    expect(container.textContent).not.toContain(HYBRID_ID)
    expect(copied("Torrent ID (qBittorrent)")).toBe(HYBRID_ID)
  })
})
