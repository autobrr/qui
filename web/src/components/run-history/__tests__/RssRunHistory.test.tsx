/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognitoState.on ? on : off }
})

import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import { planted, plantedValuesIn } from "@/test/planted"
import type { CrossSeedResultClassCounts, CrossSeedResultReasonCounts, CrossSeedRunList, CrossSeedRunListItem, CrossSeedRunResult, CrossSeedRunResultsPage } from "@/types"

import { RssRunHistory } from "../RssRunHistory"

const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

function run(id: number, overrides: Partial<CrossSeedRunListItem> = {}): CrossSeedRunListItem {
  return {
    id, triggeredBy: "scheduler", mode: "auto", status: "success", startedAt: new Date().toISOString(),
    totalFeedItems: 1281, candidatesFound: 0, crossSeedsAdded: 0, candidatesFailed: 0, candidatesSkipped: 0,
    dryRun: false, resultsKept: true, counts: noCounts, reasonCounts: {}, createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function list(runs: CrossSeedRunListItem[], overrides: Partial<CrossSeedRunList> = {}): CrossSeedRunList {
  return {
    runs,
    filterCounts: { all: runs.length, added: 0, failed: 0 },
    summary: { lastRun: runs[0] ?? null, added7Days: 0, failed7Days: 0 },
    hasOlder: false,
    ...overrides,
  }
}

type ResultInput = Omit<CrossSeedRunResult, "seq" | "at">

function lines(results: readonly ResultInput[]): CrossSeedRunResult[] {
  return results.map((result, index) => ({ ...result, seq: index + 1, at: "2026-12-05T00:00:00Z" }))
}

function page(results: CrossSeedRunResult[], overrides: Partial<CrossSeedRunResultsPage> = {}): CrossSeedRunResultsPage {
  return { results, total: results.length, classCounts: noCounts, reasonCounts: {}, resultsKept: true, skippedKept: true, upTo: results.length, newResults: 0, ...overrides }
}

const runRequests: URLSearchParams[] = []
const resultRequests: URLSearchParams[] = []

function serveRuns(answer: (params: URLSearchParams) => CrossSeedRunList) {
  server.use(http.get("*/api/cross-seed/runs", ({ request }) => {
    const params = new URL(request.url).searchParams
    runRequests.push(params)
    return HttpResponse.json(answer(params))
  }))
}

function serveResults(answer: (params: URLSearchParams) => CrossSeedRunResultsPage | Response | Promise<CrossSeedRunResultsPage>) {
  server.use(http.get("*/api/cross-seed/runs/:runId/results", async ({ request }) => {
    const params = new URL(request.url).searchParams
    resultRequests.push(params)
    const body = await answer(params)
    return body instanceof Response ? body : HttpResponse.json(body)
  }))
}

function renderHistory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RssRunHistory />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function openSection() {
  fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
}

const rows = () => screen.getAllByRole("listitem").map(item => item.textContent)

async function runRow(text: RegExp) {
  return within(await screen.findByRole("list")).findByRole("button", { name: text })
}

async function openRunRow(text: RegExp) {
  renderHistory()
  await openSection()
  fireEvent.click(await runRow(text))
  return screen.findByRole("dialog")
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  runRequests.length = 0
  resultRequests.length = 0
})

afterEach(() => {
  incognitoState.on = false
  vi.useRealTimers()
})

const added: CrossSeedResultClassCounts = { ...noCounts, added: 2, failed: 1, stranded: 1, skipped: 1278 }
const addedReasons: CrossSeedResultReasonCounts = { added: { added: 2 }, failed: { download_failed: 1 }, stranded: { pause_failed: 1 }, skipped: { no_match: 1270, skipped_recheck: 8 } }

describe("RSS run list", () => {
  it("reads the last run and the adds of 7 days in the closed header, and loads only the 10 newest runs", async () => {
    serveRuns(() => list([run(2)], { summary: { lastRun: run(2), added7Days: 4, failed7Days: 0 } }))
    renderHistory()

    const header = await screen.findByRole("button", { name: /Recent RSS runs/ })
    await waitFor(() => expect(header.textContent).toMatch(/Last run \d{2}:\d{2} · Nothing new · 4 added in 7 days/))
    expect(runRequests[0].get("limit")).toBe("10")
    expect(runRequests[0].get("offset")).toBe("0")
    expect(screen.queryByRole("list")).toBeNull()
  })

  it("says what each run did: a Quiet run, a run with adds, a dry run, and a run that failed as a whole", async () => {
    serveRuns(() => list([
      run(1),
      run(2, { counts: added, reasonCounts: addedReasons }),
      run(3, { mode: "manual", dryRun: true, counts: { ...noCounts, skipped: 1281 }, reasonCounts: { skipped: { would_add: 3, no_match: 1278 } } }),
      run(4, { status: "failed", errorMessage: "all indexers unreachable", totalFeedItems: 0 }),
    ]))
    renderHistory()
    await openSection()

    await waitFor(() => expect(rows()).toHaveLength(4))
    const texts = rows().map(text => text?.replace(/^\d{2}:\d{2}/, "TIME"))
    expect(texts).toEqual([
      "TIMEScheduledNothing new1,281 checked",
      "TIMEScheduled2 added · 1 failed · 1 stranded1,281 checked",
      "TIMEManualDry run3 would be added1,281 checked",
      "TIMEScheduledFailed0 checked",
    ])
  })

  it("filters the runs on the server with the counts of each filter, and Show older appends 20", async () => {
    serveRuns(params => {
      const offset = Number(params.get("offset"))
      const runs = Array.from({ length: Number(params.get("limit")) }, (_, index) => run(offset + index + 1, { counts: { ...noCounts, added: 1 } }))
      return list(runs, { filterCounts: { all: 40, added: 30, failed: 5 }, hasOlder: offset === 0 })
    })
    renderHistory()
    await openSection()

    expect((await screen.findByRole("tab", { name: /^All/ })).textContent).toBe("All 40")
    expect(screen.getByRole("tab", { name: /^Added/ }).textContent).toBe("Added 30")
    expect(screen.getByRole("tab", { name: /^Failed/ }).textContent).toBe("Failed 5")
    await waitFor(() => expect(rows()).toHaveLength(10))

    fireEvent.click(screen.getByRole("button", { name: "Show older" }))
    await waitFor(() => expect(rows()).toHaveLength(30))
    expect(runRequests.at(-1)?.get("offset")).toBe("10")
    expect(runRequests.at(-1)?.get("limit")).toBe("20")
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull()

    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Added/ }), { button: 0 })
    await waitFor(() => expect(runRequests.at(-1)?.get("filter")).toBe("added"))
  })
})

describe("RSS run list paging", () => {
  it("shows a run once when a new run moved the list before Show older", async () => {
    serveRuns(params => {
      const offset = Number(params.get("offset"))
      const ids = offset === 0 ? Array.from({ length: 10 }, (_, index) => 100 - index) : Array.from({ length: 20 }, (_, index) => 91 - index)
      return list(ids.map(id => run(id)), { filterCounts: { all: 31, added: 0, failed: 0 }, hasOlder: offset === 0 })
    })
    renderHistory()
    await openSection()
    await waitFor(() => expect(rows()).toHaveLength(10))

    fireEvent.click(screen.getByRole("button", { name: "Show older" }))
    await waitFor(() => expect(rows()).toHaveLength(29))
  })
})

describe("RSS run dialog", () => {
  it("says that the would-add results of an older dry run were pruned instead of an empty list", async () => {
    const counts = { ...noCounts, skipped: 1281 }
    const reasonCounts = { skipped: { would_add: 3, no_match: 1278 } }
    serveRuns(() => list([run(9, { dryRun: true, counts, reasonCounts })]))
    serveResults(() => page([], { total: 0, classCounts: counts, reasonCounts, skippedKept: false }))
    const dialog = await openRunRow(/3 would be added/)

    expect(await within(dialog).findByText("Skipped results are kept for the 10 newest runs")).toBeTruthy()
  })

  it("opens at once with the counts of the row, lists what is not skipped, then folds the skipped results into one line", async () => {
    serveRuns(() => list([run(7, { counts: added, reasonCounts: addedReasons })]))
    serveResults(() => page(lines([
      { class: "failed", reason: "download_failed", title: "Lantern.Coast.S02E04.1080p.WEB-DL-NOVA", indexerName: "IndexerA", detail: "HTTP 500 from indexer.example.invalid" },
      { class: "stranded", reason: "pause_failed", title: "Amber.Lantern.S01E05.1080p.WEB-DL-KIRI", instanceName: "main" },
      { class: "added", reason: "added", title: "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP", torrentName: "Cedar.Harbor.S01E01.1080p.WEB-DL-OTHER", instanceName: "main" },
      { class: "added", reason: "added", title: "Cedar.Harbor.S01E02.1080p.WEB-DL-GRP", instanceName: "main" },
    ]), { total: 1282, classCounts: added, reasonCounts: addedReasons }))
    const dialog = await openRunRow(/2 added/)

    expect(within(dialog).getByRole("tab", { name: /^All/ }).textContent).toBe("All 1,282")
    expect(within(dialog).getByRole("tab", { name: /^Stranded/ }).textContent).toBe("Stranded 1")
    expect(within(dialog).queryByRole("tab", { name: /^Already there/ })).toBeNull()
    expect(within(dialog).getByRole("button", { name: /1,278 skipped/ })).toBeTruthy()

    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(4))
    expect(resultRequests[0].get("class")).toBeNull()
    expect(resultRequests[0].get("limit")).toBe("4")
    expect(within(dialog).getByRole("button", { name: /No match\s*1,270/ })).toBeTruthy()
    expect(within(dialog).getByRole("button", { name: /Needs a recheck\s*8/ })).toBeTruthy()

    const failed = within(dialog).getByRole("button", { name: /Lantern.Coast/ })
    expect(failed.textContent).not.toContain("HTTP 500")
    fireEvent.click(failed)
    expect(within(dialog).getByText("HTTP 500 from indexer.example.invalid")).toBeTruthy()
  })

  it("shows the skipped results on a click on the folded line, and only one reason on a click on its count", async () => {
    serveRuns(() => list([run(7, { counts: added, reasonCounts: addedReasons })]))
    serveResults(params => page(lines(params.get("class") === "skipped"
      ? [{ class: "skipped", reason: params.get("reason") ?? "skipped_recheck", title: "Willow.Bend.S03E01.2160p.WEB-DL-NOVA" }]
      : [{ class: "added", reason: "added", title: "Cedar.Harbor.S01E01" }]), { classCounts: added, reasonCounts: addedReasons }))
    const dialog = await openRunRow(/2 added/)

    fireEvent.click(await within(dialog).findByRole("button", { name: /1,278 skipped/ }))
    await waitFor(() => expect(resultRequests.at(-1)?.get("class")).toBe("skipped"))
    expect(resultRequests.at(-1)?.get("reason")).toBeNull()
    expect(within(dialog).getByRole("tab", { selected: true }).textContent).toBe("Skipped 1,278")
    expect(await within(dialog).findByText("Willow.Bend.S03E01.2160p.WEB-DL-NOVA")).toBeTruthy()

    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: /^All/ }), { button: 0 })
    fireEvent.click(await within(dialog).findByRole("button", { name: /No match\s*1,270/ }))
    await waitFor(() => expect(resultRequests.at(-1)?.get("reason")).toBe("no_match"))
    expect(resultRequests.at(-1)?.get("class")).toBe("skipped")

    fireEvent.click(within(dialog).getByRole("button", { name: "Show every skipped reason" }))
    await waitFor(() => expect(resultRequests.at(-1)?.get("reason")).toBeNull())
  })

  it("sends the search after a pause in typing and keeps the shown results until the answer arrives", async () => {
    let release = () => {}
    serveRuns(() => list([run(7, { counts: added, reasonCounts: addedReasons })]))
    serveResults(async params => {
      if (!params.get("q")) return page(lines([{ class: "added", reason: "added", title: "Cedar.Harbor.S01E01" }]), { classCounts: added, reasonCounts: addedReasons })
      await new Promise<void>(resolve => { release = resolve })
      return page(lines([{ class: "failed", reason: "download_failed", title: "Lantern.Coast.S02E04" }]), { classCounts: { ...noCounts, failed: 1 }, reasonCounts: { failed: { download_failed: 1 } } })
    })
    const dialog = await openRunRow(/2 added/)
    await within(dialog).findByText("Cedar.Harbor.S01E01")

    fireEvent.change(within(dialog).getByRole("searchbox", { name: "Search releases and torrents" }), { target: { value: "lantern" } })
    expect(resultRequests.some(params => params.get("q"))).toBe(false)
    await waitFor(() => expect(resultRequests.at(-1)?.get("q")).toBe("lantern"))
    expect(within(dialog).getByText("Cedar.Harbor.S01E01")).toBeTruthy()

    act(() => release())
    expect(await within(dialog).findByText("Lantern.Coast.S02E04")).toBeTruthy()
    expect(within(dialog).queryByText("Cedar.Harbor.S01E01")).toBeNull()
    expect(within(dialog).getByRole("tab", { name: /^Failed/ }).textContent).toBe("Failed 1")
    expect(within(dialog).queryByRole("button", { name: /skipped/ })).toBeNull()
  })

  it("lists the would-add results of a dry run first and never folds them away", async () => {
    const counts = { ...noCounts, skipped: 1281 }
    const reasonCounts = { skipped: { would_add: 3, no_match: 1278 } }
    serveRuns(() => list([run(9, { dryRun: true, counts, reasonCounts })]))
    serveResults(() => page(lines([
      { class: "skipped", reason: "would_add", title: "Willow.Bend.S03E01" },
      { class: "skipped", reason: "would_add", title: "Willow.Bend.S03E02" },
      { class: "skipped", reason: "would_add", title: "Willow.Bend.S03E03" },
      { class: "skipped", reason: "no_match", title: "Quiet.Harbor.S01E01" },
    ]), { total: 1281, classCounts: counts, reasonCounts }))
    const dialog = await openRunRow(/3 would be added/)

    await waitFor(() => expect(within(dialog).getAllByRole("listitem").map(item => item.textContent?.slice(0, 18))).toEqual(["Willow.Bend.S03E01", "Willow.Bend.S03E02", "Willow.Bend.S03E03"]))
    expect(within(dialog).getByRole("button", { name: /1,278 skipped/ })).toBeTruthy()
  })

  it("keeps its head and its counts and offers Retry when the results fail to load", async () => {
    let fail = true
    serveRuns(() => list([run(7, { counts: added, reasonCounts: addedReasons })]))
    serveResults(() => fail
      ? new HttpResponse("boom", { status: 500 })
      : page(lines([{ class: "added", reason: "added", title: "Cedar.Harbor.S01E01" }]), { classCounts: added, reasonCounts: addedReasons }))
    const dialog = await openRunRow(/2 added/)

    expect(await within(dialog).findByText("Could not load results")).toBeTruthy()
    expect(within(dialog).getByRole("tab", { name: /^Added/ }).textContent).toBe("Added 2")
    expect(within(dialog).getByText("1,281 checked")).toBeTruthy()

    fail = false
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }))
    expect(await within(dialog).findByText("Cedar.Harbor.S01E01")).toBeTruthy()
  })

  it("opens on All each time", async () => {
    serveRuns(() => list([run(7, { counts: added, reasonCounts: addedReasons })]))
    serveResults(() => page([], { classCounts: added, reasonCounts: addedReasons }))
    let dialog = await openRunRow(/2 added/)
    fireEvent.mouseDown(within(dialog).getByRole("tab", { name: /^Failed/ }), { button: 0 })
    expect(within(dialog).getByRole("tab", { selected: true }).textContent).toBe("Failed 1")
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    fireEvent.click(await runRow(/2 added/))
    dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("tab", { selected: true }).textContent).toBe("All 1,282")
  })

  it("says that a run from before the upgrade kept no results, and asks for none", async () => {
    serveRuns(() => list([run(3, { resultsKept: false, counts: { ...noCounts, added: 2, skipped: 1278 } })]))
    serveResults(() => page([]))
    const dialog = await openRunRow(/2 added/)

    expect(within(dialog).getByText("Results from before the upgrade were not kept")).toBeTruthy()
    expect(resultRequests).toEqual([])
  })

  it("says that the skipped results of an older run were pruned", async () => {
    serveRuns(() => list([run(3, { counts: added, reasonCounts: addedReasons })]))
    serveResults(params => page([], { classCounts: added, reasonCounts: addedReasons, skippedKept: params.get("class") !== "skipped" }))
    const dialog = await openRunRow(/2 added/)

    fireEvent.click(await within(dialog).findByRole("button", { name: /1,278 skipped/ }))
    expect(await within(dialog).findByText("Skipped results are kept for the 10 newest runs")).toBeTruthy()
  })

  it("loads the first page of a run on a hover, before the run opens", async () => {
    serveRuns(() => list([run(7, { counts: added, reasonCounts: addedReasons })]))
    serveResults(() => page([], { classCounts: added, reasonCounts: addedReasons }))
    renderHistory()
    await openSection()

    fireEvent.pointerEnter(await runRow(/2 added/), { pointerType: "mouse" })
    await waitFor(() => expect(resultRequests).toHaveLength(1))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("names the instance and the cross-seed route on added, stranded and failed results only, and the class phrase for an unknown reason", async () => {
    const counts = { ...noCounts, added: 2, failed: 2, exists: 1 }
    serveRuns(() => list([run(7, { counts, reasonCounts: { added: { added: 1, added_hardlink: 1 }, failed: { crossseed_instance_cannot_see_data: 1, unknown: 1 }, exists: { exists: 1 } } })]))
    serveResults(() => page(lines([
      { class: "failed", reason: "crossseed_instance_cannot_see_data", title: "Cedar.Harbor.S01E01", instanceName: "lib", crossSeedInstanceName: "seeds" },
      { class: "failed", reason: "unknown", title: "Cedar.Harbor.S01E02" },
      { class: "added", reason: "added_hardlink", title: "Cedar.Harbor.S01E03", instanceName: "lib", crossSeedInstanceName: "seeds" },
      { class: "added", reason: "added", title: "Cedar.Harbor.S01E04", instanceName: "lib" },
      { class: "exists", reason: "exists", title: "Cedar.Harbor.S01E05", instanceName: "HiddenExists", crossSeedInstanceName: "HiddenRoute" },
    ]), { classCounts: counts }))
    const dialog = await openRunRow(/2 added/)

    const items = await waitFor(() => {
      const found = within(dialog).getAllByRole("listitem")
      expect(found).toHaveLength(5)
      return found
    })
    expect(items[0].textContent).toContain("Cross-seed instance cannot see the data")
    expect(items[0].textContent).toContain("Found on lib, routed to seeds")
    expect(items[1].textContent).toContain("Failed")
    expect(items[2].textContent).toContain("Found on lib, added to seeds")
    expect(items[3].textContent).toContain("lib")
    expect(items[4].textContent).not.toContain("Hidden")
  })

  it("shows no planted torrent name, indexer or failure message in Incognito mode", async () => {
    incognitoState.on = true
    serveRuns(() => list([run(7, { status: "partial", errorMessage: planted.message, counts: added, reasonCounts: addedReasons })]))
    serveResults(() => page(lines([
      { class: "failed", reason: "error", title: planted.name, indexerName: planted.indexer, torrentHash: planted.hash, torrentName: planted.name, instanceName: "main", detail: planted.message },
      { class: "added", reason: "added", title: planted.name, indexerName: planted.indexer, torrentName: planted.name, instanceName: "main" },
    ]), { classCounts: added, reasonCounts: addedReasons }))
    const dialog = await openRunRow(/2 added/)

    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2))
    within(dialog).getAllByRole("listitem").forEach(item => fireEvent.click(within(item).getByRole("button")))
    expect(dialog.textContent).toContain("main")
    expect(plantedValuesIn(document.body.textContent)).toEqual([])
  })
})
