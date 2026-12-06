/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"

import { TorznabSearchCachePanel } from "@/components/settings/SearchCacheSettings"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { TorznabSearchCacheStats } from "@/types"

const stats: TorznabSearchCacheStats = { entries: 3, totalHits: 9, approxSizeBytes: 2048, enabled: true, ttlMinutes: 1440 }

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TorznabSearchCachePanel />
    </QueryClientProvider>
  )
  return client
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

  it("leaves Refresh in reach while the stats refresh on their own, and holds it back during a refresh that the user starts", async () => {
    const held: (() => void)[] = []
    let hold = false
    server.use(http.get("*/api/torznab/search/cache", async () => {
      if (hold) await new Promise<void>((resolve) => { held.push(resolve) })
      return HttpResponse.json(stats)
    }))
    const client = renderPanel()
    await screen.findByDisplayValue("1440")
    const refresh = screen.getByRole<HTMLButtonElement>("button", { name: "Refresh" })

    hold = true
    void client.invalidateQueries()
    await waitFor(() => expect(held).toHaveLength(1))
    expect(refresh.disabled).toBe(false)
    held.pop()?.()
    await waitFor(() => expect(client.isFetching()).toBe(0))

    fireEvent.click(refresh)
    await waitFor(() => expect(held).toHaveLength(1))
    expect(refresh.disabled).toBe(true)
    held.pop()?.()
    await waitFor(() => expect(refresh.disabled).toBe(false))
  })

  it("keeps a TTL that is typed while the save of the one before it waits", async () => {
    let ttlMinutes = stats.ttlMinutes
    let answerSave = () => {}
    const saveAnswered = new Promise<void>((resolve) => { answerSave = resolve })
    server.use(
      http.get("*/api/torznab/search/cache", () => HttpResponse.json({ ...stats, ttlMinutes })),
      http.put("*/api/torznab/search/cache/settings", async () => {
        await saveAnswered
        ttlMinutes = 2880
        return HttpResponse.json({ ...stats, ttlMinutes })
      })
    )
    const client = renderPanel()
    const input = await screen.findByDisplayValue<HTMLInputElement>("1440")
    fireEvent.change(input, { target: { value: "2880" } })
    fireEvent.submit(input)
    await waitFor(() => expect(client.isMutating()).toBe(1))
    fireEvent.change(input, { target: { value: "4320" } })

    answerSave()
    await waitFor(() => expect(client.isMutating()).toBe(0))
    await waitFor(() => expect(client.isFetching()).toBe(0))

    expect(input.value).toBe("4320")
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false)
  })
})
