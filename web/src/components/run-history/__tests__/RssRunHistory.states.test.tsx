/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it } from "vitest"

import "@/i18n"
import { CROSS_SEED_RUNS_KEY } from "@/hooks/useCrossSeedSettings"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import type { CrossSeedResultClassCounts, CrossSeedRunList, CrossSeedRunListItem } from "@/types"

import { RssRunHistory } from "../RssRunHistory"

const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

function run(id: number, counts = noCounts): CrossSeedRunListItem {
  return {
    id, triggeredBy: "scheduler", mode: "auto", status: "success", startedAt: new Date().toISOString(),
    totalFeedItems: 1281, candidatesFound: 0, crossSeedsAdded: 0, candidatesFailed: 0, candidatesSkipped: 0,
    dryRun: false, resultsKept: true, counts, reasonCounts: {}, createdAt: new Date().toISOString(),
  }
}

function list(runs: CrossSeedRunListItem[], overrides: Partial<CrossSeedRunList> = {}): CrossSeedRunList {
  return { runs, filterCounts: { all: runs.length, added: 0, failed: 0 }, summary: { lastRun: runs[0] ?? null, added7Days: 0, failed7Days: 0 }, hasOlder: false, ...overrides }
}

function serveRuns(answer: (params: URLSearchParams) => CrossSeedRunList | Response | Promise<CrossSeedRunList>) {
  server.use(http.get("*/api/cross-seed/runs", async ({ request }) => {
    const body = await answer(new URL(request.url).searchParams)
    return body instanceof Response ? body : HttpResponse.json(body)
  }))
}

function renderHistory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RssRunHistory />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

const header = () => screen.findByRole("button", { name: /Recent RSS runs/ })
const rows = () => within(screen.getByRole("list")).getAllByRole("listitem")

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

describe("RSS run list states", () => {
  it("says No runs yet only after the server answers with no runs, and shows a placeholder until then", async () => {
    let answer = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    serveRuns(async () => {
      await answered
      return list([])
    })
    renderHistory()
    fireEvent.click(await header())

    expect((await header()).textContent).not.toContain("No runs yet")
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull()

    answer()
    await waitFor(async () => expect((await header()).textContent).toContain("No runs yet"))
  })

  it("says that the runs could not load instead of No runs yet", async () => {
    serveRuns(() => new HttpResponse("boom", { status: 500 }))
    renderHistory()

    await waitFor(async () => expect((await header()).textContent).toContain("Could not load runs"))
    expect((await header()).textContent).not.toContain("No runs yet")
  })

  it("shows a run once when a new run moved the list before Show older", async () => {
    serveRuns(params => {
      const offset = Number(params.get("offset"))
      const ids = offset === 0 ? Array.from({ length: 10 }, (_, index) => 100 - index) : Array.from({ length: 20 }, (_, index) => 91 - index)
      return list(ids.map(id => run(id)), { filterCounts: { all: 31, added: 0, failed: 0 }, hasOlder: offset === 0 })
    })
    renderHistory()
    fireEvent.click(await header())
    await waitFor(() => expect(rows()).toHaveLength(10))

    fireEvent.click(screen.getByRole("button", { name: "Show older" }))
    await waitFor(() => expect(rows()).toHaveLength(29))
  })

  it("asks for no results of a closed run when the runs refresh", async () => {
    const added = { ...noCounts, added: 1 }
    let resultRequests = 0
    serveRuns(() => list([run(7, added)]))
    server.use(http.get("*/api/cross-seed/runs/:runId/results", () => {
      resultRequests += 1
      return HttpResponse.json({ results: [], total: 0, classCounts: added, reasonCounts: {}, resultsKept: true, skippedKept: true, upTo: 0, newResults: 0, newReasonCounts: {} })
    }))
    const client = renderHistory()
    fireEvent.click(await header())
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /1 added/ }))
    await waitFor(() => expect(resultRequests).toBe(1))
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await client.invalidateQueries({ queryKey: CROSS_SEED_RUNS_KEY })
    expect(resultRequests).toBe(1)
  })

  it.each([
    { shows: "its results", results: [{ seq: 1, at: "2026-12-05T00:00:00Z", class: "added", reason: "added", title: "Cedar.Harbor.S01E01" }], kept: "Cedar.Harbor.S01E01" },
    { shows: "no results", results: [], kept: "No results" },
  ])("keeps what an open run shows ($shows) and offers Retry when a refresh fails", async ({ results, kept }) => {
    const added = { ...noCounts, added: 1 }
    let fail = false
    serveRuns(() => list([run(7, added)]))
    server.use(http.get("*/api/cross-seed/runs/:runId/results", () => fail
      ? new HttpResponse("boom", { status: 500 })
      : HttpResponse.json({ results, total: results.length, classCounts: added, reasonCounts: {}, resultsKept: true, skippedKept: true, upTo: results.length, newResults: 0, newReasonCounts: {} })))
    const client = renderHistory()
    fireEvent.click(await header())
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /1 added/ }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText(kept)

    fail = true
    await client.invalidateQueries({ queryKey: CROSS_SEED_RUNS_KEY })
    expect(await within(dialog).findByText("Could not load results")).toBeTruthy()
    expect(within(dialog).getByText(kept)).toBeTruthy()

    fail = false
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(within(dialog).queryByText("Could not load results")).toBeNull())
  })
})
