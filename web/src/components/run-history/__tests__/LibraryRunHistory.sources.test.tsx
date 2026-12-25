/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { invalidateForActivity } from "@/lib/activity-invalidation"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import type { CrossSeedResultClassCounts, CrossSeedRunResult, CrossSeedRunResultsPage, LibraryRunListItem } from "@/types"

import { LibraryRunHistory } from "../LibraryRunHistory"

const MOVIES = 1
const TV = 2
const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

let status: LibraryRunListItem["status"]
let results: Array<CrossSeedRunResult & { source: number }>
let requests: URLSearchParams[]

function add(source: number, title: string) {
  results.unshift({ source, seq: results.length + 1, at: "2026-12-05T00:00:00Z", class: "added", reason: "added", title })
}

function countsOf(source: number | null): CrossSeedResultClassCounts {
  return { ...noCounts, added: results.filter(result => source === null || result.source === source).length }
}

function serve() {
  server.use(
    http.get("*/api/cross-seed/search/runs", ({ request }) => {
      const counts = countsOf(Number(new URL(request.url).searchParams.get("instanceId")))
      const run: LibraryRunListItem = {
        id: 9, kind: "scheduled", status, startedAt: new Date().toISOString(),
        totalTorrents: 400, processed: 400, torrentsWithCrossSeeds: 0, crossSeedsAdded: counts.added, torrentsFailed: 0, torrentsSkipped: 0,
        filters: { categories: [], tags: [] }, indexerIds: [], intervalSeconds: 60, cooldownMinutes: 720,
        resultsKept: true, counts, reasonCounts: { added: { added: counts.added } }, createdAt: new Date().toISOString(),
      }
      return HttpResponse.json({ runs: [run], filterCounts: { all: 1, added: 1, failed: 0 }, summary: { lastRun: run, added7Days: 0, failed7Days: 0 }, hasOlder: false })
    }),
    http.get("*/api/cross-seed/search/runs/9/results", ({ request }) => {
      const params = new URL(request.url).searchParams
      requests.push(params)
      const source = params.has("instanceId") ? Number(params.get("instanceId")) : null
      const upTo = Number(params.get("upTo") ?? results.length)
      const matching = results.filter(result => (source === null || result.source === source) && (result.title ?? "").includes(params.get("q") ?? ""))
      const shown = matching.filter(result => result.seq <= upTo)
      const offset = Number(params.get("offset") ?? 0)
      const counts = countsOf(source)
      const page: CrossSeedRunResultsPage = {
        results: shown.slice(offset, offset + Number(params.get("limit"))), total: shown.length, classCounts: counts, reasonCounts: { added: { added: counts.added } },
        resultsKept: true, skippedKept: true, upTo, newResults: matching.length - shown.length, newReasonCounts: { added: { added: matching.length - shown.length } },
      }
      return HttpResponse.json(page)
    })
  )
}

function newClient(on: boolean) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["application-info"], { experimentalFeatures: on ? ["multiInstanceLibraryScan"] : [] })
  return client
}

async function openRun(client: QueryClient, instanceId: number) {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <LibraryRunHistory instanceId={instanceId} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByRole("button", { name: /Recent Library Scan runs/ }))
  fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /added/ }))
  return within(await screen.findByRole("dialog"))
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  requests = []
  results = []
  status = "success"
  serve()
})

describe("a run over several instances in the history of one instance", () => {
  it("shows, searches and pages only the results of that instance, also after another instance showed the run", async () => {
    for (let index = 0; index < 101; index++) add(MOVIES, `Movie ${index} shared`)
    add(TV, "Show shared")
    const client = newClient(true)

    const movies = await openRun(client, MOVIES)
    await movies.findByText("Movie 100 shared")
    fireEvent.click(await movies.findByRole("button", { name: "Show more" }))
    await movies.findByText("Movie 0 shared")
    expect(movies.queryByText("Show shared")).toBeNull()
    cleanup()

    const tv = await openRun(client, TV)
    await tv.findByText("Show shared")
    expect(tv.queryByText(/^Movie/)).toBeNull()
    fireEvent.change(tv.getByRole("searchbox"), { target: { value: "shared" } })
    await waitFor(() => expect(requests.at(-1)?.get("q")).toBe("shared"))
    await tv.findByText("Show shared")
    expect(tv.queryByText(/^Movie/)).toBeNull()

    expect(requests.map(params => [params.get("instanceId"), params.get("offset")])).toEqual([["1", "0"], ["1", "100"], ["2", "0"], ["2", "0"]])
  })

  it("announces and shows only new results of that instance while the run goes on", async () => {
    status = "running"
    add(MOVIES, "Movie first")
    add(TV, "Show first")
    const client = newClient(true)
    const tv = await openRun(client, TV)
    await tv.findByText("Show first")
    const refresh = async () => {
      const before = requests.length
      act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "library:9", timestamp: "" }))
      await waitFor(() => expect(requests.length).toBeGreaterThan(before))
      await waitFor(() => expect(client.isFetching()).toBe(0))
    }

    add(MOVIES, "Movie second")
    await refresh()
    expect(tv.queryByRole("button", { name: "Show" })).toBeNull()

    add(TV, "Show second")
    await refresh()
    fireEvent.click(await tv.findByRole("button", { name: "Show" }))
    await tv.findByText("Show second")
    expect(tv.queryByText(/^Movie/)).toBeNull()
    expect(requests.every(params => params.get("instanceId") === "2")).toBe(true)
  })

  it("asks for the whole run while the feature is off", async () => {
    add(MOVIES, "Movie first")
    add(TV, "Show first")
    const dialog = await openRun(newClient(false), TV)
    await dialog.findByText("Show first")
    fireEvent.click(await dialog.findByRole("button", { name: "Show more" }))
    await dialog.findByText("Movie first")
    expect(requests.map(params => params.toString())).toEqual(["limit=1&offset=0", "limit=100&offset=1&upTo=2"])
  })
})
