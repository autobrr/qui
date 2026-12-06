/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { invalidateForActivity } from "@/lib/activity-invalidation"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import type { CrossSeedResultClassCounts, CrossSeedResultReasonCounts, CrossSeedRunList, CrossSeedRunListItem, CrossSeedRunResult, CrossSeedRunResultsPage } from "@/types"

import { RssRunHistory } from "../RssRunHistory"
import { useRssRunNow } from "../run-now"

const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

function run(id: number, overrides: Partial<CrossSeedRunListItem> = {}): CrossSeedRunListItem {
  return {
    id, triggeredBy: "scheduler", mode: "auto", status: "success", startedAt: new Date().toISOString(),
    totalFeedItems: 1281, candidatesFound: 0, crossSeedsAdded: 0, candidatesFailed: 0, candidatesSkipped: 0,
    dryRun: false, resultsKept: true, counts: noCounts, reasonCounts: {}, createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function list(runs: CrossSeedRunListItem[]): CrossSeedRunList {
  return { runs, filterCounts: { all: runs.length, added: 0, failed: 0 }, summary: { lastRun: runs[0] ?? null, added7Days: 0, failed7Days: 0 }, hasOlder: false }
}

type ResultInput = Omit<CrossSeedRunResult, "seq" | "at">

function page(inputs: readonly ResultInput[], overrides: Partial<CrossSeedRunResultsPage> = {}): CrossSeedRunResultsPage {
  const results = inputs.map((result, index) => ({ ...result, seq: index + 1, at: "2026-12-05T00:00:00Z" }))
  return { results, total: results.length, classCounts: noCounts, reasonCounts: {}, resultsKept: true, skippedKept: true, upTo: results.length, newResults: 0, newReasonCounts: {}, ...overrides }
}

let runList: CrossSeedRunList
const resultRequests: URLSearchParams[] = []
const runRequests: URLSearchParams[] = []

function serveRuns() {
  server.use(http.get("*/api/cross-seed/runs", ({ request }) => {
    runRequests.push(new URL(request.url).searchParams)
    return HttpResponse.json(runList)
  }))
}

function serveResults(answer: (params: URLSearchParams) => CrossSeedRunResultsPage) {
  server.use(http.get("*/api/cross-seed/runs/:runId/results", ({ request }) => {
    const params = new URL(request.url).searchParams
    resultRequests.push(params)
    return HttpResponse.json(answer(params))
  }))
}

function RunNowButton() {
  const runNow = useRssRunNow({})
  return <button type="button" onClick={() => runNow.mutate({ dryRun: true })}>Run now</button>
}

function renderHistory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RunNowButton />
        <RssRunHistory />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

const rows = () => within(screen.getByRole("list")).getAllByRole("listitem").map(item => item.textContent?.replace(/^\d{2}:\d{2}/, "TIME"))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  resultRequests.length = 0
  runRequests.length = 0
  runList = list([run(1)])
})

describe("Run now", () => {
  it("adds a Running row at once and takes it away when qui refuses the run", async () => {
    let refuse = () => {}
    serveRuns()
    server.use(http.post("*/api/cross-seed/run", async () => {
      await new Promise<void>(resolve => { refuse = resolve })
      return HttpResponse.json({ error: "manual runs limited to one every 30 minutes" }, { status: 429 })
    }))
    renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    await waitFor(() => expect(rows()).toHaveLength(1))

    fireEvent.click(screen.getByRole("button", { name: "Run now" }))

    await waitFor(() => expect(rows()).toEqual(["TIMEManualDry runRunning0 checked", "TIMEScheduledNothing new1,281 checked"]))
    server.use(http.get("*/api/cross-seed/runs", () => new Promise<Response>(() => {})))
    act(() => refuse())
    await waitFor(() => expect(rows()).toEqual(["TIMEScheduledNothing new1,281 checked"]))
  })

  it("puts the run of the server in place of the Running row once the list holds it", async () => {
    serveRuns()
    server.use(http.post("*/api/cross-seed/run", () => new Promise<Response>(() => {})))
    const client = renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    await waitFor(() => expect(rows()).toHaveLength(1))
    fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    await waitFor(() => expect(rows()).toHaveLength(2))

    runList = list([run(2, { mode: "manual", dryRun: true, status: "running", totalFeedItems: 40 }), run(1)])
    act(() => invalidateForActivity(client, { kind: "crossseed.status", timestamp: "" }))

    await waitFor(() => expect(rows()).toEqual(["TIMEManualDry runRunning40 checked", "TIMEScheduledNothing new1,281 checked"]))

    runList = list([run(2, { mode: "manual", dryRun: true, totalFeedItems: 52 }), run(1)])
    act(() => invalidateForActivity(client, { kind: "crossseed.status", timestamp: "" }))

    await waitFor(() => expect(rows()).toEqual(["TIMEManualDry runNothing new52 checked", "TIMEScheduledNothing new1,281 checked"]))
  })
})

describe("A running run", () => {
  const skipped = (count: number): CrossSeedResultReasonCounts => ({ skipped: { no_match: count } })

  it("updates the counts of its row and its dialog in place, and announces new results in a bar without a new line", async () => {
    runList = list([run(7, { status: "running", totalFeedItems: 12, counts: { ...noCounts, added: 1, skipped: 10 }, reasonCounts: { added: { added: 1 }, ...skipped(10) } })])
    serveRuns()
    serveResults(params => params.get("upTo")
      ? page([], {
        classCounts: { ...noCounts, added: 1, failed: 1, skipped: 14 },
        reasonCounts: { added: { added: 1 }, failed: { download_failed: 1 }, ...skipped(14) },
        upTo: 11,
        newResults: 5,
        newReasonCounts: { failed: { download_failed: 1 }, ...skipped(4) },
      })
      : page([{ class: "added", reason: "added", title: "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP" }], {
        classCounts: { ...noCounts, added: 1, skipped: 10 },
        reasonCounts: { added: { added: 1 }, ...skipped(10) },
        upTo: 11,
      }))
    const client = renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /Running/ }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText("Cedar.Harbor.S01E01.1080p.WEB-DL-GRP")
    const bar = within(dialog).getByRole("status")
    expect(bar.textContent).toBe("")

    const runsBefore = runRequests.length
    runList = list([run(7, { status: "running", totalFeedItems: 16, counts: { ...noCounts, added: 1, failed: 1, skipped: 14 }, reasonCounts: { added: { added: 1 }, failed: { download_failed: 1 }, ...skipped(14) } })])
    act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "rss:7", timestamp: "" }))

    await waitFor(() => expect(bar.textContent).toBe("1 new result·Show"))
    expect(resultRequests.at(-1)?.get("upTo")).toBe("11")
    expect(resultRequests.at(-1)?.get("limit")).toBe("1")
    expect(within(dialog).getByRole("tab", { name: /^Failed/ }).textContent).toBe("Failed 1")
    expect(within(dialog).getByRole("button", { name: /14 skipped/ })).toBeTruthy()
    expect(within(dialog).getAllByRole("listitem").map(item => item.textContent)).toEqual([expect.stringContaining("Cedar.Harbor.S01E01")])
    await waitFor(() => expect(within(dialog).getByText(/16 checked/)).toBeTruthy())
    expect(within(dialog).getByText("1 failed")).toBeTruthy()
    const runRows = within(screen.getAllByRole("list", { hidden: true })[0]).getAllByRole("listitem", { hidden: true })
    expect(runRows.map(item => item.textContent)).toEqual([expect.stringMatching(/Running · 1 added · 1 failed16 checked$/)])
    expect(resultRequests.filter(params => !params.get("upTo"))).toHaveLength(1)
    expect(runRequests.slice(runsBefore).map(params => `${params.get("offset")}/${params.get("limit")}`)).toEqual(["0/10"])

    let searched = false
    server.use(http.get("*/api/cross-seed/runs/:runId/results", ({ request }) => {
      if (!new URL(request.url).searchParams.get("q")) return undefined
      searched = true
      return new Promise<Response>(() => {})
    }))
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search releases and torrents" }), { target: { value: "lantern" } })
    await waitFor(() => expect(searched).toBe(true))
    expect(within(dialog).getByRole("tab", { name: /^Failed/ }).textContent, "the counts stay while a search loads").toBe("Failed 1")
    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search releases and torrents" }), { target: { value: "" } })

    act(() => {
      onlineManager.setOnline(false)
      onlineManager.setOnline(true)
    })
    await waitFor(() => expect(runRequests.length).toBeGreaterThan(runsBefore + 1))
    expect(resultRequests.filter(params => !params.get("upTo")), "a reconnect loads no new lines into the list").toHaveLength(1)

    serveResults(() => page([
      { class: "failed", reason: "download_failed", title: "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA" },
      { class: "added", reason: "added", title: "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP" },
    ], { classCounts: { ...noCounts, added: 1, failed: 1, skipped: 14 }, reasonCounts: { added: { added: 1 }, failed: { download_failed: 1 }, ...skipped(14) }, upTo: 16 }))
    fireEvent.click(await within(bar).findByRole("button", { name: "Show" }))

    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2))
    expect(resultRequests.at(-1)?.get("upTo")).toBeNull()
    expect(resultRequests.at(-1)?.get("offset")).toBe("0")
    await waitFor(() => expect(bar.textContent).toBe(""))
  })

  it("keeps no bar slot in the dialog of a finished run", async () => {
    runList = list([run(8, { counts: { ...noCounts, added: 1 }, reasonCounts: { added: { added: 1 } } })])
    serveRuns()
    serveResults(() => page([{ class: "added", reason: "added", title: "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP" }], { classCounts: { ...noCounts, added: 1 }, reasonCounts: { added: { added: 1 } } }))
    renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /1 added/ }))
    const dialog = await screen.findByRole("dialog")
    await within(dialog).findByText("Cedar.Harbor.S01E01.1080p.WEB-DL-GRP")

    expect(within(dialog).queryByRole("status")).toBeNull()
  })
})
