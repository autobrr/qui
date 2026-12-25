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

import { changeLanguage } from "@/i18n"
import { invalidateAllActivity, invalidateForActivity } from "@/lib/activity-invalidation"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import { planted, plantedValuesIn } from "@/test/planted"
import type { CrossSeedResultClassCounts, CrossSeedRunResult, CrossSeedRunResultsPage, LibraryRunList, LibraryRunListItem } from "@/types"

import { ResultLine } from "../ResultLine"
import { LibraryRunHistory } from "../LibraryRunHistory"
import { libraryRunNowKey } from "../run-now"

const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

function run(id: number, overrides: Partial<LibraryRunListItem> = {}): LibraryRunListItem {
  return {
    id, instanceId: 3, kind: "scheduled", status: "success", startedAt: new Date().toISOString(),
    totalTorrents: 1200, processed: 1200, torrentsWithCrossSeeds: 0, crossSeedsAdded: 0, torrentsFailed: 0, torrentsSkipped: 0,
    filters: { categories: [], tags: [] }, indexerIds: [], intervalSeconds: 60, cooldownMinutes: 720,
    resultsKept: true, counts: noCounts, reasonCounts: {}, createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function list(runs: LibraryRunListItem[]): LibraryRunList {
  return {
    runs,
    filterCounts: { all: runs.length, added: 0, failed: 0 },
    summary: { lastRun: runs[0] ?? null, added7Days: 0, failed7Days: 0 },
    hasOlder: false,
  }
}

type ResultInput = Omit<CrossSeedRunResult, "seq" | "at">

function page(inputs: readonly ResultInput[], overrides: Partial<CrossSeedRunResultsPage> = {}): CrossSeedRunResultsPage {
  const results = inputs.map((result, index) => ({ ...result, seq: index + 1, at: "2026-12-05T00:00:00Z" }))
  return { results, total: results.length, classCounts: noCounts, reasonCounts: {}, resultsKept: true, skippedKept: true, upTo: results.length, newResults: 0, newReasonCounts: {}, ...overrides }
}

const runRequests: URLSearchParams[] = []
const resultRequests: Array<{ runId: string; params: URLSearchParams }> = []

function serveRuns(answer: LibraryRunList) {
  server.use(http.get("*/api/cross-seed/search/runs", ({ request }) => {
    runRequests.push(new URL(request.url).searchParams)
    return HttpResponse.json(answer)
  }))
}

function serveResults(answer: (params: URLSearchParams) => CrossSeedRunResultsPage | Promise<CrossSeedRunResultsPage>) {
  server.use(http.get("*/api/cross-seed/search/runs/:runId/results", async ({ request, params }) => {
    const search = new URL(request.url).searchParams
    resultRequests.push({ runId: String(params.runId), params: search })
    return HttpResponse.json(await answer(search))
  }))
}

const MAIN = { id: 3, name: "main" }
const SEEDS = { id: 4, name: "seeds" }
const pickInstance = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })

function renderHistory(client = new QueryClient({ defaultOptions: { queries: { retry: false } } }), instances = [MAIN]) {
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <LibraryRunHistory instances={instances} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function openSection() {
  fireEvent.click(await screen.findByRole("button", { name: /Recent Library Scan runs/ }))
}

const rows = () => screen.getAllByRole("listitem").map(item => item.textContent?.replace(/^\d{2}:\d{2}/, "TIME"))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
  runRequests.length = 0
  resultRequests.length = 0
})

afterEach(() => {
  incognitoState.on = false
})

async function openRun(name: RegExp) {
  renderHistory()
  await openSection()
  fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name }))
  return screen.findByRole("dialog")
}

describe("Library run list", () => {
  it("lists the runs of the only instance with the trigger and how many Search candidates each run searched", async () => {
    serveRuns(list([
      run(3, { kind: "manual", status: "running", processed: 240, counts: { ...noCounts, added: 2 } }),
      run(2, { status: "canceled", processed: 30, counts: { ...noCounts, added: 1 } }),
      run(1),
    ]))
    renderHistory()
    await openSection()

    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(rows()).toEqual([
      "TIMEManualRunning · 2 added240 of 1,200 searched",
      "TIMEScheduledCanceled · 1 added30 of 1,200 searched",
      "TIMEScheduledNothing new1,200 of 1,200 searched",
    ])
    expect(runRequests[0].has("instanceId")).toBe(false)
    expect(screen.queryByRole("tablist", { name: "Instance" })).toBeNull()
    expect(screen.getByRole("tab", { name: /^Failed/ }).textContent).toBe("Failed 0")
    expect(runRequests[0].get("limit")).toBe("10")
  })
})

describe("a Library run that is starting", () => {
  it("shows a starting run in the history of all instances and of each instance that it runs on", async () => {
    serveRuns(list([run(1)]))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    void client.getMutationCache()
      .build(client, { mutationKey: libraryRunNowKey("manual"), meta: { instanceIds: [4] }, mutationFn: () => new Promise<never>(() => {}) })
      .execute(undefined)
    renderHistory(client, [MAIN, SEEDS])
    await openSection()
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(rows()[0]).toMatch(/^TIMEManualRunning/)

    pickInstance("main")
    await waitFor(() => expect(rows()).toEqual(["TIMEScheduledNothing new1,200 of 1,200 searched"]))
    pickInstance("seeds")
    await waitFor(() => expect(rows()).toHaveLength(2))
  })
})

describe("Library run dialog", () => {
  it("keeps the add method and shows what happened to each copy after recheck", async () => {
    const counts = { ...noCounts, added: 4 }
    const reasonCounts = { added: { added_hardlink: 4 } }
    const recheckCounts = { seeding: 1, checking: 1, incomplete: 1, mismatch: 1 }
    serveRuns(list([run(9, { counts, reasonCounts, recheckCounts, crossSeedsAdded: 4 })]))
    const copy = { class: "added", reason: "added_hardlink", torrentName: "Winter River" } as const
    serveResults(() => page([
      { ...copy, title: "First copy", recheck: "seeding" },
      { ...copy, title: "Second copy", recheck: "checking" },
      { ...copy, title: "Third copy", recheck: "incomplete", missingBytes: 4096, recovery: {
        keptFiles: 10, keptBytes: 128 * 1024 * 1024, copyFiles: 1, copyBytes: 24 * 1024, pendingBytes: 1024, sharedPiece: true,
      } },
      { ...copy, title: "Fourth copy", recheck: "mismatch", missingBytes: 2097152 },
    ], { classCounts: counts, reasonCounts }))

    const dialog = await openRun(/4 added.*1 seeding.*2 incomplete.*1 rechecking/)
    const result = (name: string) => within(dialog).findByRole("button", { name: new RegExp(name) })
    expect((await result("First copy")).textContent).toContain("Seeding")
    expect((await result("Second copy")).textContent).toContain("Rechecking")
    const shared = await result("Third copy")
    expect(shared.textContent).toMatch(/Incomplete.*4.*KiB missing.*About 25.*KiB extra space/)
    fireEvent.click(shared)
    expect(within(dialog).getByText("Missing files").nextElementSibling?.textContent).toMatch(/1.*KiB/)
    expect(within(dialog).getByText(/shares a piece.*Keep this torrent paused/)).toBeTruthy()
    const mismatch = (await result("Fourth copy")).textContent
    expect(mismatch).toContain("Added with hardlinks")
    expect(mismatch).toMatch(/Content mismatch.*2.*MiB missing/)
  })

  it.each([
    ["the first request", undefined],
    ["Show with a settled row", "incomplete"],
    ["Show with a pending row", "checking"],
  ] as const)("refreshes a recheck that finishes during %s", async (_, cached) => {
    const show = cached !== undefined
    const counts = { ...noCounts, added: 1 }
    const row = run(9, { counts, status: show ? "running" : "success", recheckCounts: { [cached ?? "checking"]: 1 } })
    serveRuns(list([row]))
    let release: (() => void) | undefined
    const previous: ResultInput = { class: "added", reason: "added", title: "First copy", recheck: "incomplete" }
    serveResults(async params => {
      if (show && (params.get("limit") === "1" || params.get("upTo") === "1")) {
        return page([{ ...previous, recheck: cached }], { classCounts: counts, newResults: params.get("upTo") === "1" ? 1 : 0 })
      }
      const first = !release
      if (first) await new Promise<void>(resolve => { release = resolve })
      const copy: ResultInput = { class: "added", reason: "added", title: "Lake Road", recheck: first ? "checking" : "seeding" }
      return page(show ? [previous, copy] : [copy], { classCounts: row.counts })
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    renderHistory(client)
    await openSection()
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /1 added/ }))
    const dialog = within(await screen.findByRole("dialog"))
    if (show) fireEvent.click(await dialog.findByRole("button", { name: "Show" }))
    await waitFor(() => expect(release).toBeDefined())
    row.counts = { ...counts, added: show ? 2 : 1 }
    row.recheckCounts = show ? { seeding: 1, incomplete: 1 } : { seeding: 1 }
    act(() => {
      invalidateForActivity(client, { kind: "runhistory.results", resourceId: "library:9:recheck", timestamp: "" })
      release?.()
    })
    await dialog.findByText("Seeding")
    expect(dialog.queryByText("Rechecking")).toBeNull()
    const requests = resultRequests.filter(({ params }) => !show || params.get("limit") !== "1")
    expect(requests).toHaveLength(2)
    expect(requests[1].params.get("upTo")).toBe(show ? "2" : "1")
  })

  it.each([
    ["running", "recheck"],
    ["success", "recheck"],
    ["running", "reconnect"],
  ] as const)("refreshes a %s run on %s without moving the reader past newly added rows", async (status, event) => {
    const counts = { ...noCounts, added: 1 }
    const reasonCounts = { added: { added: 1 } }
    const row = run(9, { status, counts, reasonCounts, recheckCounts: { checking: 1 } })
    serveRuns(list([row]))
    let settled = false
    serveResults(params => {
      const added: ResultInput = { class: "added", reason: "added", title: "Lake Road", recheck: settled ? "seeding" : "checking" }
      const newer: ResultInput = { class: "failed", reason: "search_failed", title: "New arrival" }
      const latest = settled && status === "running" && !params.has("upTo")
      return page(latest ? [newer, added] : [added], {
        classCounts: counts, reasonCounts, upTo: latest ? 2 : 1,
        newResults: settled && status === "running" && !latest ? 1 : 0,
      })
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    renderHistory(client)
    await openSection()
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /1 rechecking/ }))
    const dialog = within(await screen.findByRole("dialog"))
    await dialog.findByText("Rechecking")
    settled = true
    row.recheckCounts = { seeding: 1 }
    act(() => {
      if (event === "reconnect") invalidateAllActivity(client)
      else {
        invalidateForActivity(client, { kind: "runhistory.results", resourceId: "library:9", timestamp: "" })
        invalidateForActivity(client, { kind: "runhistory.results", resourceId: "library:9:recheck", timestamp: "" })
      }
    })
    await dialog.findByText("Seeding")
    expect(await dialog.findByText("1 seeding")).toBeTruthy()
    expect(dialog.queryByText("New arrival")).toBeNull()
    if (status === "running") {
      fireEvent.click(await dialog.findByRole("button", { name: "Show" }))
      await dialog.findByText("New arrival")
    }
  })

  it("translates site skips, audio misses and rejection counts in saved rows", async () => {
    await changeLanguage("de")
    try {
      const row = { class: "skipped", seq: 1, at: "2026-12-05T00:00:00Z", torrentName: "Quiet Orchard" } as const
      render(<ul>
        <ResultLine kind="library" result={{ ...row, reason: "no_site", detail: "Redacted (source site) · Orpheus (you already seed it there)" }} />
        <ResultLine kind="library" result={{ ...row, reason: "no_site", detail: "skipped: already seeded from 2 tracker(s) · Redacted (source site)" }} />
        <ResultLine kind="library" result={{ ...row, reason: "no_site", detail: "load torznab indexers: database unavailable (retry later) · Orpheus (unknown future reason)" }} />
        <ResultLine kind="library" result={{ ...row, reason: "no_match", detail: "Orpheus (filename search returned no results) · Torznab (group/site mismatch ×1, year mismatch ×3, 2 excluded by content filters)" }} />
        <ResultLine kind="library" result={{ ...row, reason: "no_match", detail: "Redacted (no admissible file evidence: incomplete or inconsistent catalog-file evidence) · Orpheus (invalid or duplicate full file table entry)" }} />
      </ul>)
      expect(screen.getByText("Redacted (Quellseite) · Orpheus (du seedest dort bereits)")).toBeTruthy()
      expect(screen.getByText("du seedest bereits auf 2 Trackern · Redacted (Quellseite)")).toBeTruthy()
      expect(screen.getByText("Torznab-Indexer konnten nicht geladen werden · Orpheus (Unbekannt)")).toBeTruthy()
      expect(screen.getByText("Orpheus (Dateinamensuche ohne Treffer) · Torznab (Abweichung bei Gruppe oder Seite ×1, Jahr stimmt nicht überein ×3, 2 durch Inhaltsfilter ausgeschlossen)")).toBeTruthy()
      expect(screen.getByText("Redacted (Torrent-Details fehlen oder widersprechen sich) · Orpheus (ungültige Dateiliste)")).toBeTruthy()
    } finally {
      await changeLanguage("en")
    }
  })

  it("shows the filters and the RED and OPS lookups of the run in its head, and names the Search candidate of each result", async () => {
    const counts = { ...noCounts, added: 1, skipped: 1 }
    const reasonCounts = { added: { added: 1 }, skipped: { no_match: 1 } }
    serveRuns(list([run(9, {
      counts, reasonCounts, crossSeedsAdded: 1,
      filters: { categories: ["music"], tags: [], excludeTags: ["seedonly"] },
      gazelleSummary: [{ site: "redacted.sh", name: "RED", asked: 4, matched: 1, failed: 0 }],
    })]))
    serveResults(params => params.get("class") === "skipped"
      ? page([{ class: "skipped", reason: "no_match", detail: "Orpheus (filename search returned no results)", torrentName: "Quiet.Orchard.2024.FLAC-GRP", torrentHash: "b".repeat(40) }], { classCounts: counts, reasonCounts })
      : page([{ class: "added", reason: "added", title: "Quiet.Fields.2024.FLAC-OTHER", torrentName: "Quiet.Fields.2024.FLAC-GRP", torrentHash: "a".repeat(40), indexerName: "RED" }], { classCounts: counts, reasonCounts, total: 2 }))
    renderHistory()
    await openSection()
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /1 added/ }))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByRole("heading").textContent).toMatch(/^Library Scan run /)
    expect(within(dialog).getByText("Include: categories music")).toBeTruthy()
    expect(within(dialog).getByText("Exclude: tags seedonly")).toBeTruthy()
    expect(within(dialog).getByText("RED/OPS: RED: 4 asked, 1 matched, 0 failed")).toBeTruthy()
    expect(within(dialog).queryByText(/Stopped at the limit/)).toBeNull()
    expect(within(dialog).getByText("1,200 of 1,200 searched")).toBeTruthy()

    const added = await within(dialog).findByRole("button", { name: /Quiet\.Fields\.2024\.FLAC-OTHER/ })
    expect(added.textContent).toContain("for Quiet.Fields.2024.FLAC-GRP")
    expect(resultRequests[0].runId).toBe("9")

    fireEvent.click(within(dialog).getByRole("button", { name: /^No match/ }))
    const noMatch = await within(dialog).findByRole("button", { name: /Quiet\.Orchard\.2024\.FLAC-GRP/ })
    expect(noMatch.textContent).toContain("No match")
    expect(noMatch.textContent).not.toContain("for ")
    expect(noMatch.textContent).toContain("Orpheus (filename search returned no results)")
    fireEvent.click(noMatch)
    expect(within(dialog).queryByText("Error")).toBeNull()
  })

  it("shows a canceled run as canceled, not as an error", async () => {
    serveRuns(list([run(8, { status: "canceled", errorMessage: "search run canceled", processed: 30 })]))
    serveResults(() => page([]))
    const dialog = await openRun(/Canceled/)

    expect(within(dialog).getByText("Canceled")).toBeTruthy()
    expect(within(dialog).queryByText(/search run canceled/)).toBeNull()
  })

  it("says that the results of a run from before the upgrade were not kept", async () => {
    serveRuns(list([run(4, { resultsKept: false, counts: { ...noCounts, failed: 2 } })]))
    renderHistory()
    await openSection()
    fireEvent.click(await within(await screen.findByRole("list")).findByRole("button", { name: /2 failed/ }))

    expect(await within(await screen.findByRole("dialog")).findByText("Results from before the upgrade were not kept")).toBeTruthy()
    expect(resultRequests).toHaveLength(0)
  })

  it("says where a scheduled run stopped at its limit, and names the Cross-seed instance of a routed add", async () => {
    const counts = { ...noCounts, added: 1 }
    serveRuns(list([run(5, { searchLimit: 400, waitingTorrents: 200, counts, reasonCounts: { added: { added: 1 } } })]))
    serveResults(() => page([{
      class: "added", reason: "added", title: "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP", torrentName: "Cedar.Harbor.S01E01.1080p.WEB-DL-GRP",
      instanceName: "main", crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
    }], { classCounts: counts }))
    const dialog = await openRun(/1 added/)

    expect(within(dialog).getByText("Stopped at the limit of 400 searches. 200 torrents wait for the next run.")).toBeTruthy()
    expect(within(dialog).queryByText(/^Include:|^Exclude:|^RED\/OPS:/)).toBeNull()
    expect(await within(dialog).findByText("Found on main, added to seeds")).toBeTruthy()
  })

  it("shows no planted torrent name, hash, indexer, category, tag or message in incognito mode", async () => {
    incognitoState.on = true
    const counts = { ...noCounts, added: 1, failed: 1 }
    const plantedResult = { title: planted.name, torrentName: planted.name, torrentHash: planted.hash, indexerName: planted.indexer, detail: planted.message }
    serveRuns(list([run(6, {
      counts, reasonCounts: { added: { added: 1 }, failed: { search_failed: 1 } }, errorMessage: planted.message,
      filters: { categories: [planted.category], tags: [planted.tag], excludeCategories: [planted.category], excludeTags: [planted.tag] },
      gazelleSummary: [{ site: "planted.example.invalid", name: planted.indexer, asked: 1, matched: 0, failed: 0 }],
    })]))
    serveResults(() => page([
      { class: "added", reason: "added", ...plantedResult },
      { class: "failed", reason: "search_failed", ...plantedResult },
    ], { classCounts: counts }))
    const dialog = await openRun(/1 added/)

    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2))
    for (const line of within(dialog).getAllByRole("button", { expanded: false })) fireEvent.click(line)
    expect(within(dialog).getAllByText("Search failed").length).toBeGreaterThan(0)
    expect(plantedValuesIn(document.body.textContent)).toEqual([])
  })
})
