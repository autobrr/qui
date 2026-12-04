/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"

import { TorznabSearchCachePanel } from "@/components/settings/SearchCacheSettings"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { TorznabSearchCacheStats } from "@/types"

const stats: TorznabSearchCacheStats = { entries: 3, totalHits: 9, approxSizeBytes: 2048, enabled: true, ttlMinutes: 1440 }

function renderPanel() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TorznabSearchCachePanel />
    </QueryClientProvider>
  )
}

describe("Search cache settings", () => {
  it("shows a failed load of the stats once", async () => {
    server.use(http.get("*/api/torznab/search/cache", () => HttpResponse.json({ error: "cache offline" }, { status: 500 })))
    renderPanel()

    expect(await screen.findByText("This section did not load.")).toBeTruthy()
    expect(screen.getAllByRole("alert")).toHaveLength(1)
    expect(screen.queryByText("Cache settings")).toBeNull()
  })

  it("shows a failed refresh of the stats once, and keeps the cache settings", async () => {
    let fail = false
    server.use(http.get("*/api/torznab/search/cache", () => fail ? HttpResponse.json({ error: "cache offline" }, { status: 500 }) : HttpResponse.json(stats)))
    renderPanel()
    expect(await screen.findByDisplayValue("1440")).toBeTruthy()

    fail = true
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }))

    expect(await screen.findByText("Could not refresh. The values shown may be out of date.")).toBeTruthy()
    expect(screen.getAllByText("Could not refresh. The values shown may be out of date.")).toHaveLength(1)
    expect(screen.getByDisplayValue("1440")).toBeTruthy()
  })
})
