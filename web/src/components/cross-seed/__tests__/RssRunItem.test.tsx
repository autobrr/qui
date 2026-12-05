/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { HttpResponse, http } from "msw"
import type { ReactElement } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { server } from "@/test/msw/server"
import type { CrossSeedResultClassCounts, CrossSeedRunListItem, CrossSeedRunResult, CrossSeedRunResultsPage } from "@/types"

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, opts?: Record<string, unknown>) =>
        opts && "message" in opts ? `${key}:${String(opts.message)}`
          : opts && "name" in opts ? `${key}:${String(opts.name)}`
            : opts && "crossSeed" in opts ? `${key}:${String(opts.source)}->${String(opts.crossSeed)}`
              : opts && "shown" in opts ? `${key}:${String(opts.shown)}/${String(opts.total)}` : key,
    }),
  }
})

const incognitoState = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognitoState.on ? on : off }
})

import { planted, plantedValuesIn } from "@/test/planted"
import { RSSRunItem } from "../RssRunItem"

const noCounts: CrossSeedResultClassCounts = { added: 0, exists: 0, skipped: 0, stranded: 0, failed: 0 }

type ResultInput = Omit<CrossSeedRunResult, "seq" | "at">

function countsOf(results: readonly ResultInput[]): CrossSeedResultClassCounts {
  const counts = { ...noCounts }
  for (const result of results) {
    counts[result.class] += 1
  }
  return counts
}

function makeRun(overrides: Partial<CrossSeedRunListItem> = {}): CrossSeedRunListItem {
  return {
    id: 1,
    triggeredBy: "auto",
    mode: "auto",
    status: "failed",
    startedAt: "2026-01-01T00:00:00Z",
    totalFeedItems: 0,
    candidatesFound: 0,
    crossSeedsAdded: 0,
    candidatesFailed: 0,
    candidatesSkipped: 0,
    dryRun: false,
    resultsKept: true,
    counts: noCounts,
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  }
}

function lines(results: readonly ResultInput[]): CrossSeedRunResult[] {
  return results.map((result, i) => ({ ...result, seq: i + 1, at: "2026-01-01T00:00:00Z" }))
}

function page(results: CrossSeedRunResult[], overrides: Partial<CrossSeedRunResultsPage> = {}): CrossSeedRunResultsPage {
  return {
    results,
    total: results.length,
    classCounts: noCounts,
    reasonCounts: {},
    resultsKept: true,
    skippedKept: true,
    upTo: results.length,
    newResults: 0,
    ...overrides,
  }
}

function serveResults(results: readonly ResultInput[]) {
  const all = lines(results)
  server.use(http.get("*/api/cross-seed/runs/:runId/results", () => HttpResponse.json(page(all))))
}

const touchWindow = window as Window & { ontouchstart?: unknown }

beforeEach(() => {
  delete touchWindow.ontouchstart
})

afterEach(() => {
  incognitoState.on = false
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  cleanup()
})

function renderWithTooltips(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>{ui}</TooltipProvider>
    </QueryClientProvider>
  )
}

async function openRun(results: readonly ResultInput[], overrides: Partial<CrossSeedRunListItem> = {}) {
  serveResults(results)
  const view = renderWithTooltips(
    <RSSRunItem run={makeRun({ status: "success", counts: countsOf(results), ...overrides })} formatDateValue={() => "just now"} />
  )
  fireEvent.click(view.container.querySelector("[aria-expanded]")!)
  await waitFor(() => expect(view.container.querySelector("section")).not.toBeNull())
  return view
}

describe("RSSRunItem", () => {
  it("shows the full run error in a tooltip when the error is cut off", () => {
    const message = "all indexers unreachable"
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50)
    renderWithTooltips(
      <RSSRunItem run={makeRun({ errorMessage: message })} formatDateValue={() => "just now"} />
    )

    fireEvent.focus(screen.getByText(`automation.runError:${message}`))
    expect(screen.getByRole("tooltip").textContent).toContain(`automation.runError:${message}`)
  })

  it("shows the full cut-off run error on a tap on a phone, also when the run has no results to open", () => {
    touchWindow.ontouchstart = null
    const message = "all indexers unreachable"
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50)
    renderWithTooltips(
      <RSSRunItem run={makeRun({ errorMessage: message })} formatDateValue={() => "just now"} />
    )

    const error = screen.getByText(`automation.runError:${message}`)
    fireEvent.pointerDown(error, { pointerType: "touch" })
    fireEvent.pointerUp(error, { pointerType: "touch" })
    fireEvent.click(error)

    expect(screen.getByRole("tooltip").textContent).toContain(`automation.runError:${message}`)
  })

  it("renders no error span when the run has no errorMessage", () => {
    const { container } = renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success" })} formatDateValue={() => "just now"} />
    )

    expect(container.textContent).not.toContain("automation.runError")
  })

  it("shows only the labeled instance name on a result that is not routed", async () => {
    const { container } = await openRun([{ instanceId: 1, instanceName: "lib", class: "added", reason: "added", torrentName: "Cedar.Harbor.S01E01" }])

    expect(screen.getByText("runResult.instanceLabel").parentElement?.textContent).toBe("runResult.instanceLabellib")
    expect(container.textContent).not.toContain("route.")
    expect(container.textContent).not.toContain("runResult.matches")
  })

  it("names the instance that held the match and the Cross-seed instance on a routed add", async () => {
    const { container } = await openRun([{
      instanceId: 1, instanceName: "lib", class: "added", reason: "added_hardlink", torrentName: "Cedar.Harbor.S01E01",
      crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
    }])

    expect(container.textContent).toContain("crossseed:route.foundOnAddedTo:lib->seeds")
  })

  it("labels the status of a failed routed add", async () => {
    const { container } = await openRun([{
      instanceId: 1, instanceName: "lib", class: "failed", reason: "crossseed_instance_cannot_see_data", detail: "backend detail",
      crossSeedInstanceId: 2, crossSeedInstanceName: "seeds",
    }], { status: "partial" })

    expect(container.textContent).toContain("crossseed:runResult.reasons.crossSeedCannotSee")
    expect(container.textContent).toContain("backend detail")
    expect(container.textContent).toContain("crossseed:route.foundOnRoutedTo:lib->seeds")
  })

  it("shows no planted torrent name, indexer or failure message in incognito mode", async () => {
    incognitoState.on = true
    const { container } = await openRun([
      { instanceId: 1, instanceName: "lib", indexerName: planted.indexer, title: planted.name, class: "added", reason: "added", torrentHash: planted.hash, torrentName: planted.name },
      { instanceId: 1, instanceName: "lib", indexerName: planted.indexer, title: planted.name, class: "failed", reason: "error", detail: planted.message },
      { indexerName: planted.indexer, title: planted.name, class: "failed", reason: "download_failed", detail: `torrent download failed after 4 attempts: HTTP 500 from ${planted.tracker}` },
    ], { status: "partial", errorMessage: planted.message })

    expect(container.textContent).toContain("lib")
    expect(plantedValuesIn(container.textContent)).toEqual([])
  })

  it("shows the labeled indexer once and hides the instance on exists and skipped results", async () => {
    const { container } = await openRun([
      { indexerName: "TrackerA", title: "Cedar.Harbor.S01E01", class: "skipped", reason: "no_match" },
      { instanceId: 1, instanceName: "HiddenInst", indexerName: "TrackerC", title: "Cedar.Harbor.S01E02", class: "skipped", reason: "skipped_recheck", crossSeedInstanceId: 2, crossSeedInstanceName: "HiddenRoute" },
      { instanceId: 1, instanceName: "HiddenExists", indexerName: "TrackerD", title: "Cedar.Harbor.S01E03", class: "exists", reason: "exists" },
    ])

    expect(screen.getAllByText("TrackerA")).toHaveLength(1)
    expect(screen.getAllByText("TrackerC")).toHaveLength(1)
    expect(screen.getAllByText("TrackerD")).toHaveLength(1)
    expect(container.textContent).not.toContain("HiddenInst")
    expect(container.textContent).not.toContain("HiddenRoute")
    expect(container.textContent).not.toContain("HiddenExists")
    expect(container.textContent).not.toContain("runResult.instanceLabel")
  })

  it("distinguishes instance and indexer labels even when both share the same name", async () => {
    const { container } = await openRun([
      { instanceId: 1, instanceName: "TrackerA", indexerName: "TrackerA", title: "Cedar.Harbor.S01E01.WEB", class: "added", reason: "added", torrentName: "Cedar.Harbor.S01E01" },
    ])

    expect(screen.getAllByText("TrackerA")).toHaveLength(2)
    expect(screen.getByText("runResult.indexerLabel").parentElement?.textContent).toBe("runResult.indexerLabelTrackerA")
    expect(screen.getByText("runResult.instanceLabel").parentElement?.textContent).toBe("runResult.instanceLabelTrackerA")
    expect(container.textContent).toContain("runResult.matches:Cedar.Harbor.S01E01")
  })

  it("groups results by Result class with a reason for each line, and lists an unmatched Feed item under Skipped", async () => {
    const { container } = await openRun([
      { indexerName: "TrackerA", title: "Cedar.Harbor.S01E01", class: "skipped", reason: "no_match", detail: "no viable candidates" },
      { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E02", class: "added", reason: "added" },
      { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E03", class: "stranded", reason: "alignment_failed" },
      { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E04", class: "failed", reason: "download_failed", detail: "indexer said 500" },
      { instanceId: 1, instanceName: "lib", indexerName: "TrackerA", title: "Cedar.Harbor.S01E05", class: "exists", reason: "exists" },
    ], { status: "partial" })

    const sections = Array.from(container.querySelectorAll("section"))
    expect(sections.map(section => section.querySelector("h4")?.textContent)).toEqual([
      "crossseed:runResult.classes.failed",
      "crossseed:runResult.classes.stranded",
      "crossseed:runResult.classes.added",
      "crossseed:runResult.classes.exists",
      "crossseed:runResult.classes.skipped",
    ])
    const skipped = sections[4]
    expect(skipped.textContent).toContain("Cedar.Harbor.S01E01")
    expect(skipped.textContent).toContain("crossseed:runResult.reasons.noMatch")
    expect(skipped.textContent).toContain("no viable candidates")
    expect(sections[0].textContent).toContain("crossseed:runResult.reasons.downloadFailed")
    expect(sections[0].textContent).toContain("indexer said 500")
    expect(sections[2].textContent).toContain("lib")
    expect(sections[3].textContent).not.toContain("lib")
  })

  it("shows the phrase of its class for a reason that this version does not know, in the only group", async () => {
    const { container } = await openRun([{ title: "Cedar.Harbor.S01E01", class: "failed", reason: "unknown" }], { status: "failed" })

    expect(container.querySelectorAll("section")).toHaveLength(1)
    expect(container.querySelector("section")?.textContent).toContain("Cedar.Harbor.S01E01")
    expect(screen.getAllByText("crossseed:runResult.classes.failed").some(el => el.tagName === "SPAN")).toBe(true)
  })

  it("asks for no results until the run opens, then loads 100 and Show more loads the next page of the same read", async () => {
    const all = lines(Array.from({ length: 130 }, (_, i) => ({ title: `Lantern.Coast.S02E${i}`, class: "skipped" as const, reason: "no_match" })))
    const requests: URLSearchParams[] = []
    server.use(http.get("*/api/cross-seed/runs/:runId/results", ({ request }) => {
      const params = new URL(request.url).searchParams
      requests.push(params)
      const offset = Number(params.get("offset") ?? 0)
      const limit = Number(params.get("limit") ?? 100)
      return HttpResponse.json(page(all.slice(offset, offset + limit), { total: all.length, upTo: 130 }))
    }))
    const { container } = renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success", counts: { ...noCounts, skipped: 130 } })} formatDateValue={() => "just now"} />
    )
    expect(requests).toHaveLength(0)

    fireEvent.click(container.querySelector("[aria-expanded]")!)
    await waitFor(() => expect(container.querySelectorAll("li")).toHaveLength(100))
    expect(requests[0].get("limit")).toBe("100")
    expect(requests[0].get("upTo")).toBeNull()
    expect(screen.getByText("runResult.showing:100/130")).toBeTruthy()

    fireEvent.click(screen.getByText("runResult.showMore"))
    await waitFor(() => expect(container.querySelectorAll("li")).toHaveLength(130))
    expect(requests[1].get("offset")).toBe("100")
    expect(requests[1].get("upTo")).toBe("130")
    expect(screen.queryByText("runResult.showMore")).toBeNull()
  })

  it("says that a run from before the upgrade kept no results, and asks for none", async () => {
    const requests: string[] = []
    server.use(http.get("*/api/cross-seed/runs/:runId/results", ({ request }) => {
      requests.push(request.url)
      return HttpResponse.json(page([]))
    }))
    const { container } = renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success", resultsKept: false, crossSeedsAdded: 2, candidatesSkipped: 1278 })} formatDateValue={() => "just now"} />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(await screen.findByText("runResult.notKept")).toBeTruthy()
    expect(requests).toEqual([])
  })

  it("says that the skipped results of an older run were pruned", async () => {
    const all = lines([{ title: "Cedar.Harbor.S01E02", class: "added", reason: "added" }])
    server.use(http.get("*/api/cross-seed/runs/:runId/results", () => HttpResponse.json(page(all, { skippedKept: false }))))
    renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success", counts: { ...noCounts, added: 1, skipped: 1270 } })} formatDateValue={() => "just now"} />
    )
    fireEvent.click(document.querySelector("[aria-expanded]")!)

    expect(await screen.findByText("runResult.skippedNotKept")).toBeTruthy()
  })

  it("offers Retry when the results fail to load", async () => {
    let fail = true
    server.use(http.get("*/api/cross-seed/runs/:runId/results", () => fail
      ? new HttpResponse("boom", { status: 500 })
      : HttpResponse.json(page(lines([{ title: "Cedar.Harbor.S01E02", class: "added", reason: "added" }])))))
    const { container } = renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success", counts: { ...noCounts, added: 1 } })} formatDateValue={() => "just now"} />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)

    expect(await screen.findByText("runResult.loadFailed")).toBeTruthy()
    fail = false
    fireEvent.click(screen.getByText("runResult.retry"))
    expect(await screen.findByText("Cedar.Harbor.S01E02")).toBeTruthy()
  })

  it("says when Show more fails, and Show more tries again", async () => {
    const all = lines(Array.from({ length: 130 }, (_, i) => ({ title: `Lantern.Coast.S02E${i}`, class: "skipped" as const, reason: "no_match" })))
    let failNextPage = true
    server.use(http.get("*/api/cross-seed/runs/:runId/results", ({ request }) => {
      const offset = Number(new URL(request.url).searchParams.get("offset") ?? 0)
      if (offset > 0 && failNextPage) {
        return new HttpResponse("boom", { status: 500 })
      }
      return HttpResponse.json(page(all.slice(offset, offset + 100), { total: all.length, upTo: 130 }))
    }))
    const { container } = renderWithTooltips(
      <RSSRunItem run={makeRun({ status: "success", counts: { ...noCounts, skipped: 130 } })} formatDateValue={() => "just now"} />
    )
    fireEvent.click(container.querySelector("[aria-expanded]")!)
    await waitFor(() => expect(container.querySelectorAll("li")).toHaveLength(100))

    fireEvent.click(screen.getByText("runResult.showMore"))
    expect(await screen.findByText("runResult.loadFailed")).toBeTruthy()
    expect(container.querySelectorAll("li")).toHaveLength(100)

    failNextPage = false
    fireEvent.click(screen.getByText("runResult.showMore"))
    await waitFor(() => expect(container.querySelectorAll("li")).toHaveLength(130))
    expect(screen.queryByText("runResult.loadFailed")).toBeNull()
  })
})
