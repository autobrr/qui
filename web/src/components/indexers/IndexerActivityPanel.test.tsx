/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"
import { formatISOTimestamp } from "@/lib/dateTimeUtils"
import type { IndexerActivityStatus } from "@/types"

const mocks = vi.hoisted(() => ({
  status: { cooldownIndexers: [] } as IndexerActivityStatus,
  formatters: { formatISOTimestamp: (iso: string) => formatISOTimestamp(iso, { timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }) },
}))

vi.mock("@/lib/api", () => ({ api: { getIndexerActivityStatus: () => Promise.resolve(mocks.status) } }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({ useDateTimeFormatters: () => mocks.formatters }))

import { IndexerActivityPanel } from "./IndexerActivityPanel"

describe("IndexerActivityPanel", () => {
  it("names each kind of wait", async () => {
    const until = "2026-12-01T12:00:00.000Z"
    mocks.status = {
      cooldownIndexers: [
        { indexerId: 1, indexerName: "Alder", cooldownEnd: until, kind: "prowlarr_unavailable", scopes: ["query", "grab"] },
        { indexerId: 2, indexerName: "Birch", cooldownEnd: until, kind: "prowlarr_query_limit", scopes: ["query"] },
        { indexerId: 3, indexerName: "Cedar", cooldownEnd: until, kind: "rate_limit", scopes: ["grab"] },
      ],
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IndexerActivityPanel />
      </QueryClientProvider>
    )

    expect(await screen.findByText("Unavailable in Prowlarr until 2026-12-01 12:00")).toBeTruthy()
    expect(screen.getByText("Prowlarr query limit reached")).toBeTruthy()
    expect(screen.getByText("Rate limited")).toBeTruthy()
    expect(screen.queryByText(/Disabled/)).toBeNull()
  })
})
