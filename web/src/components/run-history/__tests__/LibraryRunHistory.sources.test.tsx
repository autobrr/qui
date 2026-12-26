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
import type { CrossSeedResultClassCounts, CrossSeedRunResult, CrossSeedRunResultsPage, CrossSeedSearchSource, LibraryRunListItem } from "@/types"

import { LibraryRunHistory } from "../LibraryRunHistory"
import { libraryRunNowKey } from "../run-now"

const MOVIES = 1
const TV = 2
const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

let status: LibraryRunListItem["status"]
let errorMessage: string | undefined
let sources: CrossSeedSearchSource[] | undefined
let results: Array<CrossSeedRunResult & { source: number }>
let requests: URLSearchParams[]

function sourceOf(instanceId: number, instanceName: string): CrossSeedSearchSource {
  return {
    instanceId, instanceName, state: "completed", totalTorrents: 200, processed: 200, torrentsWithCrossSeeds: 0, crossSeedsAdded: 0,
    torrentsFailed: 0, torrentsSkipped: 0, waitingTorrents: 0, reasonCounts: {},
  }
}

function add(source: number, title: string) {
  results.unshift({ source, seq: results.length + 1, at: "2026-12-05T00:00:00Z", class: "added", reason: "added", title })
}

function countsOf(source: number | null): CrossSeedResultClassCounts {
  return { ...noCounts, added: results.filter(result => source === null || result.source === source).length }
}

function serve() {
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json({ error: "temporary error" }, { status: 503 })),
    http.get("*/api/cross-seed/search/runs", ({ request }) => {
      const instanceId = new URL(request.url).searchParams.get("instanceId")
      const counts = countsOf(instanceId === null ? null : Number(instanceId))
      const run: LibraryRunListItem = {
        id: 9, instanceId: sources ? undefined : TV, kind: "scheduled", status, errorMessage, startedAt: new Date().toISOString(),
        totalTorrents: 400, processed: 400, torrentsWithCrossSeeds: 0, crossSeedsAdded: counts.added, torrentsFailed: 0, torrentsSkipped: 0,
        filters: { categories: [], tags: [] }, indexerIds: [], intervalSeconds: 60, cooldownMinutes: 720,
        resultsKept: true, counts, reasonCounts: { added: { added: counts.added } }, createdAt: new Date().toISOString(), sources,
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

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

const INSTANCES = [{ id: MOVIES, name: "Movies" }, { id: TV, name: "TV" }]

const titleLine = () => screen.getByRole("button", { name: /^Recent Library Scan runs/ }).textContent

const pickInstance = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })

async function openHistory(client: QueryClient, instanceId?: number, currentInstanceId?: number) {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <LibraryRunHistory instances={INSTANCES} currentInstanceId={currentInstanceId} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  fireEvent.click(await screen.findByRole("button", { name: /Recent Library Scan runs/ }))
  if (instanceId !== undefined) {
    await screen.findByRole("list")
    const name = instanceId === MOVIES ? "Movies" : "TV"
    pickInstance(name)
    await waitFor(() => expect(titleLine()).toMatch(`runs${name} · Last run`))
  }
  return within(await screen.findByRole("list")).findByRole("button")
}

async function openRun(client: QueryClient, instanceId?: number) {
  const row = await openHistory(client, instanceId)
  fireEvent.focus(row)
  fireEvent.click(row)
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
  errorMessage = undefined
  sources = [sourceOf(MOVIES, "Movies"), sourceOf(TV, "TV")]
  serve()
})

describe("a run over several instances in the history of one instance", () => {
  it("shows, searches and pages only the results of that instance, also after another instance showed the run", async () => {
    for (let index = 0; index < 101; index++) add(MOVIES, `Movie ${index} shared`)
    add(TV, "Show shared")
    const client = newClient()

    const movies = await openRun(client, MOVIES)
    await movies.findByText("Movie 100 shared")
    fireEvent.click(await movies.findByRole("button", { name: "Show more" }))
    await movies.findByText("Movie 0 shared")
    expect(movies.queryByText("Show shared")).toBeNull()
    cleanup()

    const tv = await openRun(client, TV)
    expect(tv.queryByText(/^Movie/)).toBeNull()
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
    const client = newClient()
    await (await openRun(client, MOVIES)).findByText("Movie first")
    cleanup()
    requests = []
    const tv = await openRun(client, TV)
    expect(tv.queryByText(/^Movie/)).toBeNull()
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

  it("asks for a run of one instance without naming the instance", async () => {
    sources = undefined
    for (let index = 0; index < 101; index++) add(TV, `Show ${index}`)
    const dialog = await openRun(newClient(), TV)
    await dialog.findByText("Show 100")
    fireEvent.click(await dialog.findByRole("button", { name: "Show more" }))
    await dialog.findByText("Show 0")
    expect(requests.map(params => params.toString())).toEqual(["limit=100&offset=0", "limit=100&offset=100&upTo=101"])
  })
})

it("counts three or more instances in the row and names each one in the dialog", async () => {
  sources = [sourceOf(MOVIES, "Movies"), sourceOf(TV, "TV"), sourceOf(3, "Music")]
  const row = await openHistory(newClient())
  expect(row.textContent).toContain("Scheduled·3 instances")
  fireEvent.click(row)
  const dialog = within(await screen.findByRole("dialog"))
  for (const source of sources) dialog.getByText(source.instanceName)
})

it("names the instance of a run without a record per instance, in the row and in the dialog", async () => {
  sources = undefined
  const row = await openHistory(newClient())
  expect(row.textContent).toMatch(/Scheduled·TV/)
  fireEvent.click(row)
  expect((await screen.findByRole("dialog")).textContent).toMatch(/Scheduled·TV·Nothing new/)
})

it("shows a starting run in the history of all instances and of each instance that it runs on", async () => {
  const client = newClient()
  void client.getMutationCache()
    .build(client, { mutationKey: libraryRunNowKey("manual"), meta: { instanceIds: [TV] }, mutationFn: () => new Promise<never>(() => {}) })
    .execute(undefined)
  await openHistory(client, MOVIES)
  const rows = () => within(screen.getByRole("list")).getAllByRole("listitem").map(row => row.textContent)
  expect(rows()).toHaveLength(1)
  pickInstance("TV")
  await waitFor(() => expect(rows()).toHaveLength(2))
  pickInstance("All instances")
  await waitFor(() => expect(rows()[0]).toMatch(/ManualRunning/))
  expect(rows()).toHaveLength(2)
})

it("keeps the name of the instance before in the title line, and opens none of its runs, while the runs of the picked instance load", async () => {
  await openHistory(newClient(), MOVIES)
  let answer = () => {}
  const hold = new Promise<void>(resolve => { answer = resolve })
  server.use(http.get("*/api/cross-seed/search/runs", async () => { await hold }))
  pickInstance("TV")
  const row = () => within(screen.getByRole("list")).getByRole("button")
  expect(titleLine()).toMatch(/runsMovies · Last run/)
  fireEvent.click(row())
  expect(screen.queryByRole("dialog")).toBeNull()
  answer()
  await waitFor(() => expect(row().hasAttribute("disabled")).toBe(false))
  expect(titleLine()).toMatch(/runsTV · Last run/)
  fireEvent.click(row())
  expect(await screen.findByRole("dialog")).toBeTruthy()
})

it.each([
  ["all instances", undefined, /Movies, TVRunning/],
  ["the instance that waits", TV, /ScheduledWaiting/],
  ["the instance that qui searches now", MOVIES, /ScheduledSearching/],
])("says Searching only for the instance that qui searches now, in the history of %s", async (_, instanceId, outcome) => {
  status = "running"
  sources = sources?.map(source => ({ ...source, state: "searching", processed: 12 }))
  const row = await openHistory(newClient(), instanceId, MOVIES)
  expect(row.textContent).toMatch(outcome)
  fireEvent.click(row)
  const dialog = await screen.findByRole("dialog")
  if (instanceId === undefined) {
    const lines = within(within(dialog).getByRole("list", { name: "Instances" })).getAllByRole("listitem").map(line => line.textContent)
    expect(lines).toEqual(["Movies · Searching · 12 of 200 searched", "TV · Waiting · 12 of 200 searched"])
  }
})

it("keeps a problem of the whole run in the dialog of an instance that finished", async () => {
  errorMessage = "torznab failed, only RED/OPS searched: timeout"
  const dialog = await openRun(newClient(), TV)
  expect(dialog.getByText(/torznab failed, only RED\/OPS searched/)).toBeTruthy()
})

describe("a run over several instances that lost one of them", () => {
  const outage = "dial tcp 192.0.2.7:8080: connect: connection refused"

  beforeEach(() => {
    status = "partial"
    errorMessage = `Movies was not searched: ${outage}. Its torrents wait for the next run; the fair turn was not saved`
    sources = [
      { ...sourceOf(MOVIES, "Movies"), state: "unavailable", totalTorrents: 0, processed: 0, unavailableInstanceId: MOVIES, unavailableInstanceName: "Movies", unavailableCause: outage },
      { ...sourceOf(TV, "TV"), state: "nothing_due", totalTorrents: 0, processed: 0 },
    ]
  })

  it.each([
    ["all instances", undefined, /Movies, TVCompleted with warnings/],
    ["the lost instance", MOVIES, /ScheduledNot searched/],
    ["the other instance", TV, /ScheduledNothing due/],
  ])("has the outcome of %s in its row, also when it added nothing", async (_, instanceId, outcome) => {
    const row = await openHistory(newClient(), instanceId)
    expect(row.textContent).toMatch(outcome)
    expect(screen.getByRole("tab", { name: /^Failed/ }).textContent).toBe("Failed or warnings 0")
    const named = instanceId && INSTANCES.find(({ id }) => id === instanceId)?.name
    expect(titleLine()).toMatch(`runs${named ? `${named} · ` : ""}Last run`)
  })

  it("says one time in the dialog which instance was unavailable and why, and keeps every other warning", async () => {
    const dialog = await openRun(newClient())
    const lines = within(dialog.getByRole("list", { name: "Instances" })).getAllByRole("listitem").map(line => line.textContent)
    expect(lines).toEqual([`Movies · Not searched${outage}`, "TV · Nothing due"])
    expect(dialog.getByText(/^Warning:/).textContent).toBe("Warning: the fair turn was not saved")
  })

  it("shows the outage one time, beside the problem of the whole run, in the dialog of the lost instance", async () => {
    const dialog = await openRun(newClient(), MOVIES)
    expect(dialog.getByText(`Movies is unavailable: ${outage}`)).toBeTruthy()
    expect(dialog.getByText(/^Warning:/).textContent).toBe("Warning: the fair turn was not saved")
  })

  it("shows the problem of the whole run, and no outage of another instance, in the dialog of the other instance", async () => {
    const dialog = await openRun(newClient(), TV)
    expect(dialog.getByText(/^Warning:/).textContent).toBe("Warning: the fair turn was not saved")
  })

  it.each([
    ["all instances", undefined, 1],
    ["the lost instance", MOVIES, 1],
    ["the other instance", TV, 0],
  ])("shows a cause that contains a semicolon as often as it should in the dialog of %s", async (_, instanceId, times) => {
    const cause = "failed to decrypt password; instance will be unavailable until password is re-entered via web UI"
    const shared = "torznab failed, only RED/OPS searched: Rig A: timeout; Rig B: status 503"
    errorMessage = `Movies was not searched: ${cause}. Its torrents wait for the next run; ${shared}`
    sources = sources?.map(source => source.unavailableCause ? { ...source, unavailableCause: cause } : source)
    const dialog = await openRun(newClient(), instanceId)
    expect(dialog.getByText(/^Warning:/).textContent).toBe(`Warning: ${shared}`)
    expect(screen.getByRole("dialog").textContent?.split("instance will be unavailable")).toHaveLength(times + 1)
  })

  it("keeps the word Failed for a run where no instance finished", async () => {
    status = "failed"
    add(TV, "Show first")
    sources = sources?.map(source => ({ ...source, state: "interrupted", unavailableInstanceName: "Movies", unavailableCause: outage }))
    errorMessage = `Movies was interrupted: ${outage}; TV was interrupted because Movies is unavailable: ${outage}`
    const row = await openHistory(newClient())
    expect(row.textContent).toMatch(/Movies, TVFailed · 1 added/)
  })
})

describe("the instance of a result", () => {
  it.each([
    ["the whole run", undefined, true],
    ["one instance", TV, false],
  ])("shows on a torrent that is already there in %s: %s", async (_, instanceId, named) => {
    results.unshift({ source: TV, seq: 1, at: "2026-12-05T00:00:00Z", class: "exists", reason: "exists", title: "Show there", instanceId: TV, instanceName: "TV" })
    const dialog = await openRun(newClient(), instanceId)
    const line = await dialog.findByRole("button", { name: /Show there/ })
    expect(line.textContent?.endsWith("TV")).toBe(named)
  })
})
