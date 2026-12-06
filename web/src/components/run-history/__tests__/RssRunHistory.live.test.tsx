/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { invalidateForActivity } from "@/lib/activity-invalidation"
import { api } from "@/lib/api"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { server } from "@/test/msw/server"
import type { CrossSeedResultClassCounts, CrossSeedRunList, CrossSeedRunListItem } from "@/types"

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

let runList: CrossSeedRunList
const runRequests: URLSearchParams[] = []

function serveRuns() {
  server.use(http.get("*/api/cross-seed/runs", ({ request }) => {
    runRequests.push(new URL(request.url).searchParams)
    return HttpResponse.json(runList)
  }))
}

function RunNowButton() {
  const runNow = useRssRunNow({})
  return <button type="button" onClick={() => runNow.mutate({ dryRun: true })}>Run now</button>
}

function renderHistory(staleTime = 0) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })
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

  it("keeps the Running row after qui starts the run until the list holds it", async () => {
    serveRuns()
    renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    await waitFor(() => expect(rows()).toHaveLength(1))
    let answer: (() => void) | undefined
    server.use(http.get("*/api/cross-seed/runs", async () => {
      await new Promise<void>(resolve => { answer = resolve })
      return HttpResponse.json(runList)
    }))
    server.use(http.post("*/api/cross-seed/run", () => HttpResponse.json(run(2, { mode: "manual", dryRun: true, status: "running", totalFeedItems: 0 }))))

    fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    await waitFor(() => expect(answer).toBeDefined())
    await act(async () => { await Promise.resolve() })
    expect(rows()).toEqual(["TIMEManualDry runRunning0 checked", "TIMEScheduledNothing new1,281 checked"])

    runList = list([run(2, { mode: "manual", dryRun: true, status: "running", totalFeedItems: 3 }), run(1)])
    act(() => answer?.())
    await waitFor(() => expect(rows()).toEqual(["TIMEManualDry runRunning3 checked", "TIMEScheduledNothing new1,281 checked"]))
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
  it("shows a run in the Added list once it adds its first torrent", async () => {
    const running = (added: number) => run(7, { status: "running", totalFeedItems: 12, crossSeedsAdded: added, counts: { ...noCounts, added, skipped: 10 } })
    runList = list([running(0), run(1, { crossSeedsAdded: 2, counts: { ...noCounts, added: 2 } })])
    runList.filterCounts = { all: 2, added: 1, failed: 0 }
    server.use(http.get("*/api/cross-seed/runs", ({ request }) => {
      const params = new URL(request.url).searchParams
      runRequests.push(params)
      if (params.get("filter") !== "added") return HttpResponse.json(runList)
      return HttpResponse.json({ ...runList, runs: runList.runs.filter(item => item.counts.added > 0) })
    }))
    const client = renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /^Added/ }), { button: 0 })
    await waitFor(() => expect(rows()).toEqual(["TIMEScheduled2 added1,281 checked"]))

    runList = list([running(1), run(1, { crossSeedsAdded: 2, counts: { ...noCounts, added: 2 } })])
    runList.filterCounts = { all: 2, added: 2, failed: 0 }
    act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "rss:7", timestamp: "" }))

    await waitFor(() => expect(rows()).toEqual(["TIMEScheduledRunning · 1 added12 checked", "TIMEScheduled2 added1,281 checked"]))
    expect(screen.getByRole("tab", { name: /^Added/ }).textContent).toBe("Added 2")
  })

  it("keeps every older run in the Added list when the running run joins it", async () => {
    const added = (id: number) => run(id, { totalFeedItems: id, crossSeedsAdded: 1, counts: { ...noCounts, added: 1 } })
    let all = [run(99, { status: "running", totalFeedItems: 99 }), ...Array.from({ length: 12 }, (_, index) => added(12 - index))]
    server.use(http.get("*/api/cross-seed/runs", ({ request }) => {
      const params = new URL(request.url).searchParams
      runRequests.push(params)
      const matching = params.get("filter") === "added" ? all.filter(item => item.counts.added > 0) : all
      const offset = Number(params.get("offset"))
      const runs = matching.slice(offset, offset + Number(params.get("limit")))
      return HttpResponse.json({ ...list(all), runs, filterCounts: { all: all.length, added: all.filter(item => item.counts.added > 0).length, failed: 0 }, hasOlder: offset + runs.length < matching.length })
    }))
    const client = renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    fireEvent.mouseDown(await screen.findByRole("tab", { name: /^Added/ }), { button: 0 })
    await waitFor(() => expect(rows()).toHaveLength(10))
    fireEvent.click(await screen.findByRole("button", { name: "Show older" }))
    await waitFor(() => expect(rows()).toHaveLength(12))

    all = [run(99, { status: "running", totalFeedItems: 99, counts: { ...noCounts, added: 1 } }), ...all.slice(1)]
    act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "rss:99", timestamp: "" }))

    await waitFor(() => expect(rows()).toHaveLength(13))
    expect(rows()?.map(row => Number(row?.match(/(\d+) checked$/)?.[1]))).toEqual([99, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull()
  })

  it("keeps the newer counts when an older refresh of the list answers last", async () => {
    runList = list([run(7, { status: "running", totalFeedItems: 12 })])
    let held: { answer: CrossSeedRunList; release: () => void } | undefined
    let holdNext = false
    server.use(http.get("*/api/cross-seed/runs", async ({ request }) => {
      runRequests.push(new URL(request.url).searchParams)
      const answer = runList
      if (holdNext) {
        holdNext = false
        await new Promise<void>(resolve => { held = { answer, release: resolve } })
      }
      return HttpResponse.json(answer)
    }))
    const client = renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    await waitFor(() => expect(rows()).toEqual(["TIMEScheduledRunning12 checked"]))
    await waitFor(() => expect(client.isFetching()).toBe(0))

    const original = api.listCrossSeedRuns.bind(api)
    const calls: Promise<CrossSeedRunList>[] = []
    vi.spyOn(api, "listCrossSeedRuns").mockImplementation(params => {
      const call = original(params)
      calls.push(call)
      return call
    })
    holdNext = true
    act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "rss:7", timestamp: "" }))
    await waitFor(() => expect(held).toBeDefined())
    const late = calls[0]
    runList = list([run(7, { status: "running", totalFeedItems: 16 })])
    act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "rss:7", timestamp: "" }))
    await waitFor(() => expect(rows()).toEqual(["TIMEScheduledRunning16 checked"]))

    await act(async () => {
      held?.release()
      await late
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(rows()).toEqual(["TIMEScheduledRunning16 checked"])
  })

  it("keeps the live counts of its row when Show older loads more runs", async () => {
    const older = Array.from({ length: 9 }, (_, index) => run(index + 1))
    runList = { ...list([run(10, { status: "running", totalFeedItems: 12 }), ...older]), hasOlder: true }
    server.use(http.get("*/api/cross-seed/runs", ({ request }) => {
      const params = new URL(request.url).searchParams
      runRequests.push(params)
      if (params.get("offset") === "0") return HttpResponse.json(runList)
      return HttpResponse.json({ ...list([run(0)]), hasOlder: false })
    }))
    const client = renderHistory()
    fireEvent.click(await screen.findByRole("button", { name: /Recent RSS runs/ }))
    await waitFor(() => expect(rows()?.[0]).toBe("TIMEScheduledRunning12 checked"))

    runList = { ...list([run(10, { status: "running", totalFeedItems: 16 }), ...older]), hasOlder: true }
    act(() => invalidateForActivity(client, { kind: "runhistory.results", resourceId: "rss:10", timestamp: "" }))
    await waitFor(() => expect(rows()?.[0]).toBe("TIMEScheduledRunning16 checked"))

    runList = { ...list([run(10, { status: "running", totalFeedItems: 12 }), ...older]), hasOlder: true }
    fireEvent.click(screen.getByRole("button", { name: "Show older" }))

    await waitFor(() => expect(rows()).toHaveLength(11))
    expect(rows()?.[0]).toBe("TIMEScheduledRunning16 checked")
  })
})
