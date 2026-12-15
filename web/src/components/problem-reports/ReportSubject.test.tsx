/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { _resetProblemReportDraftForTests, updateProblemReportDraft } from "@/components/problem-reports/draft"
import { closeProblemReport, openProblemReport } from "@/components/problem-reports/open"
import { ProblemReportDialogRoot } from "@/components/problem-reports/ProblemReportDialog"
import { searchSubject } from "@/components/problem-reports/search-subject"
import { SystemNoticeDetail } from "@/components/ui/SystemNotice"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, applyServerSettings, markClientSettingsUnavailable, seedAndMarkReady } from "@/lib/client-settings"
import { BRRBIN_URL, sentReportList } from "@/test/brrbin"
import { server } from "@/test/msw/server"
import type { CrossSeedSearchDecisionTrace, ProblemReportFacts, ProblemReportPayload, SystemNotice } from "@/types"

const recording: SystemNotice = { kind: "recording_stopped", severity: "error", dismissible: false, cause: "disk full at /data", openedAt: "2026-11-19T08:30:00Z" }
const lowDisk: SystemNotice = { kind: "low_disk", severity: "warning", dismissible: true, cause: "5% free", openedAt: "2026-11-19T07:00:00Z" }

const facts: ProblemReportFacts = {
  brrbinUrl: BRRBIN_URL,
  qui: {
    version: "1.2.3",
    startedAt: "2026-11-19T08:00:00Z",
    os: "linux",
    arch: "amd64",
    appContainer: false,
    database: "sqlite",
    logLevel: "DEBUG",
    experimentalFeatures: ["problemReports"],
  },
  instances: [],
  notices: [lowDisk, { ...recording, cause: "disk full at <path>" }],
  logs: { warnings: ["WRN slow"], all: ["DBG candidate rejected", "WRN slow"] },
}

const searchFacts: ProblemReportFacts = {
  ...facts,
  matchPolicy: {
    titleRescue: true,
    individualEpisodes: false,
    sizeTolerancePercent: 5,
    allowMissingCandidateGroup: false,
    skipSizeCheck: false,
    seasonPack: { skipRepackCompare: false, simplifyHdrCompare: false, simplifyWebCompare: false, skipYearCompare: false },
  },
  searchScope: { torznabIndexers: [{ id: 7, name: "Example Indexer" }], torznabSkipped: [], gazelleSites: [{ site: "orpheus.network", status: "not_asked", reason: "no_api_key" }] },
}

const trace: CrossSeedSearchDecisionTrace = {
  sourceSize: 1024,
  tolerancePercent: 5,
  totalResults: 4,
  sizeFiltered: 1,
  releaseFiltered: 3,
  lateContentFiltered: 0,
  duplicateFiltered: 0,
  finalMatches: 0,
  indexers: [{ indexerId: 7, status: "searched", candidates: 4 }],
}

const searchInputs = { instanceId: 3, hash: "a".repeat(40), pick: { indexerIds: [7], gazelleSites: ["redacted.sh"] }, findIndividualEpisodes: true }

function serve(served: ProblemReportFacts = facts, answers: Response[] = []) {
  const factsQueries: URLSearchParams[] = []
  const reports: ProblemReportPayload[] = []
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json({ experimentalFeatures: ["problemReports"], problemReports: true })),
    http.get("*/api/problem-reports/facts", ({ request }) => {
      factsQueries.push(new URL(request.url).searchParams)
      return HttpResponse.json(served)
    }),
    http.get("*/api/problem-reports/sender", () => HttpResponse.json({ anonymous: true })),
    http.get("*/api/problem-reports", () => HttpResponse.json(sentReportList())),
    http.post("*/api/problem-reports", async ({ request }) => {
      const report = JSON.parse((await request.formData()).get("report") as string) as ProblemReportPayload
      reports.push(report)
      return answers[reports.length - 1] ?? HttpResponse.json({ id: "r1", submissionId: report.submissionId, title: "t", sentAt: "2026-11-19T09:00:00Z", status: "received", text: report.text }, { status: 201 })
    })
  )
  return { factsQueries, reports }
}

function mount(notice?: SystemNotice) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        {notice && <SystemNoticeDetail notice={notice} />}
        <ProblemReportDialogRoot />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function openSearchReport(withTrace = true, searchTrace = trace) {
  const lookups = [{ site: "redacted.sh", name: "Redacted (API)", shortName: "Redacted", indexerId: -1001, status: "no_match" as const }]
  act(() => openProblemReport({
    startedFrom: "search",
    search: searchSubject({
      ...searchInputs,
      trace: withTrace ? searchTrace : undefined,
      torrentName: "Example.Show.S01.1080p.WEB-DL-GRP",
      indexerNameMap: { 7: "Example Indexer" },
      gazelleLookups: lookups,
      breakdown: "qui cross-seed search report\nsource: Example.Show.S01.1080p.WEB-DL-GRP",
    }),
  }))
}

async function send(text: string) {
  fireEvent.change(await screen.findByRole("textbox", { name: "What happened?" }), { target: { value: text } })
  fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
}

function placeholder() {
  return screen.getByRole("textbox", { name: "What happened?" }).getAttribute("placeholder")
}

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.releasePointerCapture = () => {}
})

beforeEach(markClientSettingsUnavailable)

afterEach(() => {
  act(() => closeProblemReport())
  localStorage.clear()
  _resetClientSettingsForTests()
  _resetProblemReportDraftForTests()
})

describe("Report this on a System notice", () => {
  it("opens the dialog with the notice as the subject and sends it first", async () => {
    const { reports } = serve()
    mount(recording)

    fireEvent.click(await screen.findByRole("button", { name: "Report this" }))

    const dialog = await screen.findByRole("dialog")
    const kept = await screen.findByRole("checkbox", { name: "System notice" })
    expect(kept.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "View", description: "System notice" }))
    expect(dialog.textContent).toContain("disk full at <path>")
    expect(placeholder()).toBe("What were you doing when this happened?")

    await send("Recording stops every night")
    expect(reports[0].startedFrom).toBe("notice")
    expect(reports[0].notices.map((notice) => notice.kind)).toEqual(["recording_stopped", "low_disk"])
  })

  it("sends the notice that closed on the server before the dialog opened", async () => {
    const { reports } = serve({ ...facts, notices: [lowDisk] })
    mount(recording)

    fireEvent.click(await screen.findByRole("button", { name: "Report this" }))
    await send("Recording stops every night")

    expect(reports[0].notices.map((notice) => notice.kind)).toEqual(["recording_stopped", "low_disk"])
  })

  it("sends a menu report once the user leaves the notice out", async () => {
    const { reports } = serve()
    mount(recording)

    fireEvent.click(await screen.findByRole("button", { name: "Report this" }))
    fireEvent.click(await screen.findByRole("checkbox", { name: "System notice" }))

    expect(placeholder()).toBe("What happened, and what did you expect?")
    fireEvent.click(screen.getByRole("button", { name: "View", description: "Low disk" }))
    expect(screen.getByRole("dialog").textContent).toContain("5% free")
    expect(screen.getByRole("dialog").textContent).not.toContain("disk full at <path>")
    await send("Something else broke")
    expect(reports[0].startedFrom).toBe("menu")
    expect(reports[0].notices.map((notice) => notice.kind)).toEqual(["low_disk"])
  })
  it("gives a new submission id to a later occurrence of the same notice after a report could not send", async () => {
    const { reports } = serve(facts, [HttpResponse.json({ error: "unavailable" }, { status: 502 })])
    mount(recording)

    fireEvent.click(await screen.findByRole("button", { name: "Report this" }))
    fireEvent.change(await screen.findByRole("textbox", { name: "What happened?" }), { target: { value: "Recording stops every night" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await screen.findByText("brrbin cannot take reports right now. Try again later.")
    act(() => closeProblemReport())

    const later = { ...recording, cause: "disk full at /data2", openedAt: "2026-11-20T08:30:00Z" }
    server.use(http.get("*/api/problem-reports/facts", () => HttpResponse.json({ ...facts, notices: [lowDisk, { ...later, cause: "disk full at <path>2" }] })))
    act(() => openProblemReport({ startedFrom: "notice", notice: later }))
    fireEvent.click(await screen.findByRole("button", { name: "View", description: "System notice" }))
    await screen.findByText("disk full at <path>2")
    await send("Recording stops every night")

    expect(reports[1].notices[0].openedAt).toBe(later.openedAt)
    expect(reports[1].submissionId).not.toBe(reports[0].submissionId)
  })

  it("gives a new submission id to a left-out notice after a menu report could not send", async () => {
    const { reports } = serve(facts, [HttpResponse.json({ error: "unavailable" }, { status: 502 })])
    mount(recording)

    act(() => openProblemReport())
    fireEvent.change(await screen.findByRole("textbox", { name: "What happened?" }), { target: { value: "Something else broke" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await screen.findByText("brrbin cannot take reports right now. Try again later.")
    act(() => closeProblemReport())

    fireEvent.click(await screen.findByRole("button", { name: "Report this" }))
    fireEvent.click(await screen.findByRole("checkbox", { name: "System notice" }))
    await send("Something else broke")

    expect(reports[1].notices.map((notice) => notice.kind)).toEqual(["low_disk"])
    expect(reports[1].submissionId).not.toBe(reports[0].submissionId)
  })
})

describe("Report this search", () => {
  it("waits for the saved incognito setting before showing or sending search details", async () => {
    _resetClientSettingsForTests()
    const newerRelease = { version: "v1.3.0", url: "https://github.com/autobrr/qui/releases/tag/v1.3.0" }
    const { reports } = serve({ ...searchFacts, qui: { ...searchFacts.qui, newerRelease } })
    mount()
    openSearchReport()

    const submit = await screen.findByRole("button", { name: "Send anyway" })
    const text = screen.getByRole("textbox")
    fireEvent.change(text, { target: { value: "No match" } })
    expect(submit.hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Preview" }).hasAttribute("disabled")).toBe(true)
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(screen.queryByText(/Example\.Show/)).toBeNull()
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true })

    act(() => {
      const settings = { "qui-incognito-mode": "true" }
      applyServerSettings(settings)
      seedAndMarkReady(settings)
    })
    expect(screen.getByRole("checkbox", { name: "Search details" }).getAttribute("aria-checked")).toBe("false")
    fireEvent.click(submit)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(reports).toHaveLength(1)
    expect(reports[0]).not.toHaveProperty("search")
  })

  it("starts with identifying details off in incognito, including when a draft used Everything recent", async () => {
    localStorage.setItem("qui-incognito-mode", "true")
    const { reports } = serve(searchFacts)
    mount()

    openSearchReport()
    const include = await screen.findByRole("checkbox", { name: "Search details" })
    expect(screen.queryByText(/Example\.Show|Example Indexer|candidate rejected/)).toBeNull()
    for (const option of screen.getAllByRole("checkbox")) expect(option.getAttribute("aria-checked")).toBe("false")
    expect(screen.getByRole("combobox").textContent).toBe("Leave out")
    fireEvent.click(screen.getByRole("button", { name: "View", description: "Search details" }))
    fireEvent.click(screen.getByRole("button", { name: "View", description: "Server logs" }))
    expect(screen.getByText(/Example\.Show/)).not.toBeNull()
    expect(screen.getByText(/candidate rejected/)).not.toBeNull()
    expect(include.getAttribute("aria-checked")).toBe("false")

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "No match" } })
    fireEvent.click(screen.getByRole("button", { name: "Preview" }))
    expect(screen.queryByText(/Example\.Show|Example Indexer|candidate rejected/)).toBeNull()
    expect(screen.getByText("System & browser")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(reports).toHaveLength(1))
    expect(reports[0].notices).toEqual([])
    expect(reports[0].logs).toEqual({ scope: "none", lines: [] })
    expect(reports[0]).not.toHaveProperty("search")
    expect(reports[0]).not.toHaveProperty("searchScope")
    expect(reports[0]).not.toHaveProperty("matchPolicy")
  })

  it("opens with Everything recent and the breakdown switch, and sends the search", async () => {
    const { factsQueries, reports } = serve(searchFacts)
    updateProblemReportDraft({ logScope: "warnings" })
    mount()

    openSearchReport()

    expect((await screen.findByRole("checkbox", { name: "Search details" })).getAttribute("aria-checked")).toBe("true")
    expect(screen.getByRole("combobox", { name: "Log lines to include" }).textContent).toBe("Everything recent")
    expect(screen.getByText("Cross-seed search for Example.Show.S01.1080p.WEB-DL-GRP")).not.toBeNull()
    expect(placeholder()).toBe("Which match did you expect, and on which indexer?")
    fireEvent.click(screen.getByRole("button", { name: "View", description: "Search details" }))
    expect(screen.getByRole("dialog").textContent).toContain("Rescue title mismatches")
    expect(screen.getByRole("dialog").textContent).toContain("orpheus.network · not asked: no API key")
    expect(Object.fromEntries(factsQueries[0])).toEqual({
      startedFrom: "search",
      instanceId: "3",
      hash: "a".repeat(40),
      indexerIds: "7",
      gazelleSites: "redacted.sh",
      findIndividualEpisodes: "true",
    })

    await send("Expected a match on Example Indexer")
    const [report] = reports
    expect(report.startedFrom).toBe("search")
    expect(report.logs.scope).toBe("all")
    expect(report.search).toEqual({
      trace,
      torrentName: "Example.Show.S01.1080p.WEB-DL-GRP",
      indexerNames: ["Example Indexer"],
      gazelleLookups: [expect.objectContaining({ site: "redacted.sh", status: "no_match" })],
    })
    expect(report.matchPolicy).toEqual(searchFacts.matchPolicy)
    expect(report.searchScope).toEqual(searchFacts.searchScope)
  })

  it("gives a new submission id to a draft that a menu report could not send", async () => {
    const { reports } = serve(searchFacts, [HttpResponse.json({ error: "unavailable" }, { status: 502 })])
    mount()

    act(() => openProblemReport())
    fireEvent.change(await screen.findByRole("textbox", { name: "What happened?" }), { target: { value: "No match found" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await screen.findByText("brrbin cannot take reports right now. Try again later.")
    act(() => closeProblemReport())

    openSearchReport()
    await screen.findByRole("checkbox", { name: "Search details" })
    await send("No match found")

    expect(reports.map((report) => report.startedFrom)).toEqual(["menu", "search"])
    expect(reports[1].submissionId).not.toBe(reports[0].submissionId)
  })

  it("gives a new submission id to a different search of the same torrent after a lost answer", async () => {
    const { reports } = serve(searchFacts, [HttpResponse.json({ error: "unavailable" }, { status: 502 })])
    mount()

    openSearchReport()
    fireEvent.change(await screen.findByRole("textbox", { name: "What happened?" }), { target: { value: "No match found" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await screen.findByText("brrbin cannot take reports right now. Try again later.")
    act(() => closeProblemReport())

    openSearchReport(true, { ...trace, totalResults: 9 })
    await screen.findByRole("checkbox", { name: "Search details" })
    await send("No match found")

    expect(reports[1].search?.trace?.totalResults).toBe(9)
    expect(reports[1].submissionId).not.toBe(reports[0].submissionId)
  })

  it("keeps the submission id when the user reports the same search again", async () => {
    const { reports } = serve(searchFacts, [HttpResponse.json({ error: "unavailable" }, { status: 502 })])
    mount()

    openSearchReport()
    fireEvent.change(await screen.findByRole("textbox", { name: "What happened?" }), { target: { value: "No match found" } })
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }))
    await screen.findByText("brrbin cannot take reports right now. Try again later.")
    act(() => closeProblemReport())

    openSearchReport()
    await screen.findByRole("checkbox", { name: "Search details" })
    await send("No match found")

    expect(reports[1].submissionId).toBe(reports[0].submissionId)
  })

  it("leaves out the breakdown, policy and scope together without changing the selected logs", async () => {
    const { reports } = serve(searchFacts)
    mount()

    openSearchReport()
    fireEvent.click(await screen.findByRole("checkbox", { name: "Search details" }))
    await send("No match")

    expect(reports[0].startedFrom).toBe("search")
    expect(reports[0]).not.toHaveProperty("search")
    expect(reports[0]).not.toHaveProperty("matchPolicy")
    expect(reports[0]).not.toHaveProperty("searchScope")
    expect(JSON.stringify(reports[0])).not.toContain("Example Indexer")
    expect(reports[0].logs.lines).toEqual(searchFacts.logs.all)
  })

  it("sends the RED/OPS lookups of a search with no trace", async () => {
    const { reports } = serve(searchFacts)
    mount()

    openSearchReport(false)
    expect(await screen.findByText("RED/OPS lookups: 1")).not.toBeNull()
    await send("No match on RED")

    expect(reports[0].search).not.toHaveProperty("trace")
    expect(reports[0].search?.gazelleLookups).toHaveLength(1)
  })

  it("says to set DEBUG and search again when the Log level is above DEBUG", async () => {
    serve({ ...searchFacts, qui: { ...searchFacts.qui, logLevel: "INFO" } })
    mount()

    openSearchReport()

    fireEvent.click(await screen.findByRole("button", { name: "View", description: "Server logs" }))
    expect(await screen.findByText(/Set Log level to DEBUG in Settings > Logs, search again, then report the search\./)).not.toBeNull()
  })
})

describe("Report placeholder", () => {
  it("fits a report from the menu", async () => {
    serve()
    mount()

    act(() => openProblemReport())

    await screen.findByRole("textbox", { name: "What happened?" })
    expect(placeholder()).toBe("What happened, and what did you expect?")
    await screen.findByRole("checkbox", { name: "Server logs" })
    expect(screen.queryByRole("checkbox", { name: "System notice" })).toBeNull()
    expect(screen.queryByRole("checkbox", { name: "Search details" })).toBeNull()
  })
})
