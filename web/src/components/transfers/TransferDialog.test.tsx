/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { Profiler } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { BELOW_LG_QUERY, NARROW_PHONE_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { useIncognito } from "@/lib/incognito"
import type { TransferDefaults, TransferRequest, TransferSummary } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"
import { stubPhone } from "@/test/stubPhone"

import { TransferDialog } from "./TransferDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const navigate = vi.hoisted(() => vi.fn())
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }))

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

function fakeName(hash: string): string {
  return renderHook(() => useIncognito()).result.current.torrentName({ hash, name: "" })
}

const GiB = 1024 * 1024 * 1024

let summary: TransferSummary
let refusal: string | null
let summaries: TransferRequest[]
let starts: TransferRequest[]
let commits: number
let defaults: TransferDefaults
let defaultsReads: number

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ shouldAdvanceTime: true })
  summary = {
    way: "sftp", bytes: 4 * GiB, free: 100 * GiB, freeKnown: true, noFileAccess: false, stayOnSource: 0, crossSeedsLeft: 0, crossSeedsLeftAtPath: 0, linkedFiles: 0, hints: [], newCategories: [],
    members: [
      { hash: "aaaa", name: "Show.S01.1080p-GRP", targetInstanceId: 2, savePath: "/srv/tv", sourceSavePath: "/srv/tv", category: "", tags: [] },
      { hash: "bbbb", name: "Show.S01.1080p-GRP.cs", targetInstanceId: 3, savePath: "/srv/cs", sourceSavePath: "/seed/cs", category: "", tags: [] },
    ],
  }
  refusal = null
  summaries = []
  starts = []
  commits = 0
  defaults = {
    targetInstanceId: null, savePath: "", savePathFromSource: false, category: "", categoryFromSource: true, tags: [], tagsFromSource: true,
    leaveCrossSeeds: false, after: "removeWithFiles", leaveStopped: false, way: "auto",
  }
  defaultsReads = 0
  server.use(
    http.get("*/api/transfers/defaults", () => {
      defaultsReads++
      return HttpResponse.json(defaults)
    }),
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }, { id: 3, name: "crossbox" }])),
    http.get("*/api/instances/:id/categories", () => HttpResponse.json({ tv: { name: "tv", savePath: "" } })),
    http.get("*/api/instances/:id/tags", () => HttpResponse.json([])),
    http.post("*/api/transfers/summary", async ({ request }) => {
      summaries.push(await request.json() as TransferRequest)
      return refusal ? HttpResponse.json({ error: refusal }, { status: 409 }) : HttpResponse.json(summary)
    }),
    http.post("*/api/transfers", async ({ request }) => {
      starts.push(await request.json() as TransferRequest)
      return HttpResponse.json({ id: 5 }, { status: 202 })
    })
  )
})

afterEach(() => {
  incognito.on = false
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const flushDebounce = () => act(() => vi.advanceTimersByTimeAsync(400))

const newQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

const onStarted = vi.fn()

function renderDialog(queryClient = newQueryClient()) {
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Profiler id="dialog" onRender={() => { commits++ }}>
          <TransferDialog open onOpenChange={onOpenChange} onStarted={onStarted} sourceInstanceId={1} hash="aaaa" name="Show.S01.1080p-GRP" />
        </Profiler>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return onOpenChange
}

async function pickTarget(name: string) {
  const trigger = await screen.findByRole("combobox", { name: "Target instance" })
  fireEvent.keyDown(trigger, { key: "Enter" })
  fireEvent.click(await screen.findByRole("option", { name }))
}

const summaryPanel = () => document.querySelector<HTMLElement>("section[aria-labelledby='transfer-summary-title']")!
const summaryText = () => summaryPanel().textContent ?? ""
const figureLabels = () => Array.from(summaryPanel().querySelectorAll("dt"), label => label.textContent)
const figure = (label: string) =>
  Array.from(summaryPanel().querySelectorAll("dt")).find(term => term.textContent === label)?.nextElementSibling?.textContent ?? null
const memberRow = (name: string) => Array.from(summaryPanel().querySelectorAll("li")).find(row => row.firstElementChild?.firstChild?.textContent === name)?.textContent ?? null
const openMoreOptions = () => fireEvent.click(screen.getByRole("button", { name: /More options/ }))
const startButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start Transfer" })

describe("the Transfer dialog", () => {
  it("masks saved paths and tags in incognito mode and submits the real values", async () => {
    incognito.on = true
    const fake = renderHook(() => useIncognito()).result.current
    const fields = { savePath: "/private-library", tags: ["private-first", "private-second"] }
    defaults = { ...defaults, ...fields, targetInstanceId: 2 }
    renderDialog()
    fireEvent.click(await screen.findByRole("button", { name: /More options/ }))
    const path = await screen.findByRole<HTMLInputElement>("textbox", { name: /^Save path/ })
    const tags = screen.getByRole<HTMLInputElement>("textbox", { name: /tags/i })
    expect([path.value, tags.value]).toEqual(["", ""])
    expect(path.placeholder).toBe(fake.savePath(fields.savePath))
    expect(tags.placeholder).toBe(fake.tags(fields.tags.join(", ")))
    expect(document.body.innerHTML).not.toContain("private-")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts[0]).toMatchObject(fields))
  })

  it("waits for the instances before it shows the form, and asks for another instance only when none exists", async () => {
    let answer: () => void = () => {}
    const loaded = new Promise<void>(resolve => { answer = resolve })
    server.use(http.get("*/api/instances", async () => {
      await loaded
      return HttpResponse.json([{ id: 1, name: "seedbox" }])
    }))
    renderDialog()
    await waitFor(() => expect(defaultsReads).toBe(1))
    expect(screen.queryByRole("combobox", { name: "Target instance" })).toBeNull()
    expect(screen.queryByText("Add another instance to transfer torrents to it.")).toBeNull()

    answer()
    await screen.findByText("Add another instance to transfer torrents to it.")
    expect(screen.queryByRole("combobox", { name: "Target instance" })).toBeNull()
  })

  it("offers every instance but the source as the target, shows the summary of the Transfer before it starts, and starts what the summary showed", async () => {
    const onOpenChange = renderDialog()
    const trigger = await screen.findByRole("combobox", { name: "Target instance" })
    expect(summaryText()).toContain("Select a target instance to see the summary.")
    expect(startButton().disabled).toBe(true)
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual(["homelab", "crossbox"])
    expect(summaries).toEqual([])
    fireEvent.click(screen.getByRole("option", { name: "homelab" }))
    openMoreOptions()
    fireEvent.change(screen.getByLabelText("Extra tags"), { target: { value: "moved,, kept, " } })
    await flushDebounce()

    await waitFor(() => expect(figure("Torrents")).toBe("2"))
    expect(figure("Size")).toBe("4 GiB")
    expect(figure("Way")).toBe("Copy over SFTP")
    expect(figure("Free on the target")).toBe("100 GiB")
    expect(memberRow("Show.S01.1080p-GRP")).toBe("Show.S01.1080p-GRPOn the source and the target: /srv/tv")
    expect(memberRow("Show.S01.1080p-GRP.cs")).toBe("Show.S01.1080p-GRP.csOn crossboxOn the source: /seed/cs")
    expect(summaryText()).not.toContain("less free space")
    expect(starts).toEqual([])

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toEqual({
      sourceInstanceId: 1, hash: "aaaa", targetInstanceId: 2, savePath: "", savePathFromSource: false, category: "", categoryFromSource: true,
      tags: ["moved", "kept"],
      tagsFromSource: true, leaveCrossSeeds: false, after: "removeWithFiles", leaveStopped: false, way: "auto",
    })
    expect(starts[0]).toEqual(summaries.at(-1))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onStarted).toHaveBeenCalledOnce()
    expect(toast.success).toHaveBeenCalledWith("The Transfer of Show.S01.1080p-GRP waits for its turn.", { action: expect.objectContaining({ label: "Show Transfers" }) })
    toast.success.mock.calls[0][1].action.onClick()
    expect(navigate).toHaveBeenCalledWith({ to: "/transfers" })
  })

  it("offers each choice of After the Transfer, and starts the Transfer with the source kept stopped", async () => {
    renderDialog()
    await pickTarget("homelab")
    fireEvent.keyDown(screen.getByRole("combobox", { name: /After the Transfer/ }), { key: "Enter" })
    expect((await screen.findAllByRole("option")).map(option => option.textContent)).toEqual([
      "Remove the torrent and its files from the source",
      "Remove the torrent from the source and keep its files",
      "Keep seeding on the source",
      "Stop the torrent on the source and keep it",
    ])
    fireEvent.click(screen.getByRole("option", { name: "Stop the torrent on the source and keep it" }))
    await flushDebounce()

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toMatchObject({ after: "keepStopped", leaveStopped: false })
  })

  it("warns about free space and a target without file access next to Start, and hints at TCP and μTP", async () => {
    summary = { ...summary, way: "bittorrent", free: 1 * GiB, noFileAccess: true, stayOnSource: 2, hints: [{ kind: "tcpAndUtp", instanceId: 2 }] }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(figure("Way")).toBe("BitTorrent"))
    const alerts = within(screen.getByRole("dialog")).getAllByRole("alert")
    expect(alerts.map(alert => alert.textContent)).toEqual([
      "2 cross-seeds stay on seedbox. They keep their own files through hardlinks, and qui cannot make hardlinks on homelab without file access. " +
        "To move them too, give qui file access to homelab, on qui's own disk or over SSH, or cross-seed again on homelab.",
      "The target has less free space than the Transfer needs.",
      "qui cannot see the files on homelab, so a file with other content at the same path can be replaced.",
    ])
    for (const alert of alerts) {
      expect(summaryPanel().compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(alert.compareDocumentPosition(startButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(screen.queryByText("qui checks every piece on the target before it changes the source.")).toBeNull()
    expect(summaryText()).toContain("homelab uses qBittorrent's default \"TCP and μTP\"")
  })

  it("names the other ways when a forced Transfer torrent leaves a cross-seed on the source", async () => {
    summary = { ...summary, way: "bittorrent", stayOnSource: 1 }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(figure("Way")).toBe("BitTorrent"))
    expect(within(screen.getByRole("dialog")).getAllByRole("alert").map(alert => alert.textContent)).toEqual([
      "1 cross-seed stays on seedbox. It keeps its own files through hardlinks, and a Transfer torrent cannot make hardlinks. " +
        "To move it too, select the way \"Auto\" or \"Copy through qui\".",
    ])
  })

  it("marks a cross-seed of the same target, and leaves the torrent itself unmarked", async () => {
    summary = { ...summary, members: summary.members.map(member => ({ ...member, targetInstanceId: 2 })) }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(figure("Torrents")).toBe("2"))
    expect(memberRow("Show.S01.1080p-GRP")).toBe("Show.S01.1080p-GRPOn the source and the target: /srv/tv")
    expect(memberRow("Show.S01.1080p-GRP.cs")).toBe("Show.S01.1080p-GRP.csCross-seedOn the source: /seed/csOn the target: /srv/cs")
  })

  it("names the target of the summary that shows while the summary of the next target loads", async () => {
    summary = { ...summary, noFileAccess: true }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(memberRow("Show.S01.1080p-GRP.cs")).toBe("Show.S01.1080p-GRP.csOn crossboxOn the source: /seed/cs"))
    let answer: () => void = () => {}
    server.use(http.post("*/api/transfers/summary", async ({ request }) => {
      summaries.push(await request.json() as TransferRequest)
      await new Promise<void>(resolve => { answer = resolve })
      return HttpResponse.json(summary)
    }))

    await pickTarget("crossbox")
    await flushDebounce()
    await waitFor(() => expect(summaries.at(-1)?.targetInstanceId).toBe(3))
    expect(memberRow("Show.S01.1080p-GRP")).toBe("Show.S01.1080p-GRPOn the source and the target: /srv/tv")
    expect(memberRow("Show.S01.1080p-GRP.cs")).toBe("Show.S01.1080p-GRP.csOn crossboxOn the source: /seed/cs")
    expect(screen.getByText(/qui cannot see the files on homelab/)).toBeTruthy()
    act(() => answer())
    await waitFor(() => expect(screen.getByText(/qui cannot see the files on crossbox/)).toBeTruthy())
  })

  it("shows the figures next to Start on a narrow screen, and lists the torrents on a tap", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === BELOW_LG_QUERY, media: query, addEventListener: () => {}, removeEventListener: () => {},
    }))
    try {
      let answer: () => void = () => {}
      server.use(http.post("*/api/transfers/summary", async ({ request }) => {
        summaries.push(await request.json() as TransferRequest)
        await new Promise<void>(resolve => { answer = resolve })
        return HttpResponse.json(summary)
      }))
      renderDialog()
      const target = await screen.findByRole("combobox", { name: "Target instance" })
      expect(document.querySelector("section[aria-labelledby='transfer-summary-title']")).toBeNull()
      const hint = screen.getByText("Select a target instance to see the summary.")
      expect(target.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(hint.compareDocumentPosition(startButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      await pickTarget("homelab")
      await flushDebounce()
      await waitFor(() => expect(summaries).toHaveLength(1))
      const line = screen.getByRole("region", { name: "Summary" })
      const labels = () => Array.from(line.querySelectorAll("dt"), label => label.textContent)
      const value = (label: string) =>
        Array.from(line.querySelectorAll("dt")).find(term => term.textContent === label)?.nextElementSibling?.textContent
      expect(labels()).toEqual(["Size", "Free on the target", "Way"])
      expect(line.getAttribute("aria-busy")).toBe("true")
      act(() => answer())
      await waitFor(() => expect(value("Size")).toBe("4 GiB"))
      expect(labels()).toEqual(["Size", "Free on the target", "Way"])
      expect(line.compareDocumentPosition(startButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      expect(screen.queryByText("Show.S01.1080p-GRP.cs")).toBeNull()
      const torrents = screen.getByRole("button", { name: /^Torrents/ })
      expect(torrents.textContent).toBe("Torrents2")
      expect(torrents.getAttribute("aria-expanded")).toBe("false")
      fireEvent.click(torrents)
      expect(torrents.getAttribute("aria-expanded")).toBe("true")
      expect(screen.getByText("Show.S01.1080p-GRP.cs").parentElement?.textContent).toBe("Show.S01.1080p-GRP.csOn crossbox")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("shows one line of each warning on a phone until a tap opens them, and shows them in full on a wide screen", async () => {
    summary = { ...summary, noFileAccess: true }
    const text = "qui cannot see the files on homelab, so a file with other content at the same path can be replaced."
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    expect((await screen.findByText(text)).className).not.toContain("truncate")
    expect(screen.queryByRole("button", { name: "Show the full warnings" })).toBeNull()
    cleanup()

    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === BELOW_LG_QUERY || query === NARROW_PHONE_QUERY, media: query, addEventListener: () => {}, removeEventListener: () => {},
    }))
    try {
      renderDialog()
      await pickTarget("homelab")
      await flushDebounce()
      const warning = await screen.findByText(text)
      const toggle = screen.getByRole("button", { name: "Show the full warnings" })
      expect(toggle.getAttribute("aria-expanded")).toBe("false")
      expect(warning.className).toContain("truncate")
      fireEvent.click(toggle)
      expect(screen.getByRole("button", { name: "Show one line of each warning" }).getAttribute("aria-expanded")).toBe("true")
      expect(warning.className).not.toContain("truncate")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("keeps the same figures in place before, while, and after a summary loads", async () => {
    let answer: () => void = () => {}
    server.use(http.post("*/api/transfers/summary", async ({ request }) => {
      summaries.push(await request.json() as TransferRequest)
      await new Promise<void>(resolve => { answer = resolve })
      return HttpResponse.json(summary)
    }))
    const labels = ["Torrents", "Way", "Size", "Free on the target"]
    renderDialog()
    await screen.findByRole("combobox", { name: "Target instance" })
    expect(figureLabels()).toEqual(labels)
    expect(figure("Torrents")).toBe("—")

    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(1))
    expect(figureLabels()).toEqual(labels)
    expect(summaryPanel().getAttribute("aria-busy")).toBe("true")
    act(() => answer())
    await waitFor(() => expect(figure("Torrents")).toBe("2"))
    expect(summaryPanel().getAttribute("aria-busy")).toBe("false")

    openMoreOptions()
    fireEvent.change(screen.getByLabelText("Extra tags"), { target: { value: "kept" } })
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(2))
    expect(figureLabels()).toEqual(labels)
    expect(figure("Torrents")).toBe("2")
    expect(summaryPanel().getAttribute("aria-busy")).toBe("true")
    expect(startButton().disabled).toBe(true)
    act(() => answer())
    await waitFor(() => expect(startButton().disabled).toBe(false))
    expect(summaryPanel().getAttribute("aria-busy")).toBe("false")
  })

  it("keeps Start off while the browser is offline and the summary of the last form shows", async () => {
    const queryClient = newQueryClient()
    renderDialog(queryClient)
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))

    onlineManager.setOnline(false)
    try {
      openMoreOptions()
      fireEvent.change(screen.getByLabelText("Extra tags"), { target: { value: "kept" } })
      await flushDebounce()
      await waitFor(() => expect(queryClient.getQueryCache().findAll({ queryKey: ["transfers", "summary"] })
        .some(query => query.state.fetchStatus === "paused")).toBe(true))
      expect(figure("Torrents")).toBe("2")
      expect(startButton().disabled).toBe(true)
    } finally {
      act(() => onlineManager.setOnline(true))
    }
    await waitFor(() => expect(startButton().disabled).toBe(false))
    expect(summaries.at(-1)?.tags).toEqual(["kept"])
  })

  it("says when qBittorrent does not report the free space", async () => {
    summary = { ...summary, freeKnown: false, free: 0 }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(summaryText()).toContain("Free space unknown"))
    expect(figure("Free on the target")).toBe("Unknown")
    expect(summaryText()).not.toContain("less free space")
  })

  it("shows why qui refuses the Transfer, and does not start it", async () => {
    refusal = "The torrent is already moving to homelab."
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(summaryText()).toContain("qui does not start this Transfer: The torrent is already moving to homelab."))
    expect(startButton().disabled).toBe(true)
  })

  it("folds the extra options, counts the options that are set, and starts the Transfer into a target category whose name equals the value of No category", async () => {
    server.use(http.get("*/api/instances/:id/categories", () => HttpResponse.json({ __none__: { name: "__none__", savePath: "" } })))
    renderDialog()
    await screen.findByRole("combobox", { name: "Target instance" })
    expect(screen.queryByLabelText("Extra tags")).toBeNull()
    openMoreOptions()
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toContain("Same as on the source")

    await pickTarget("homelab")
    const category = screen.getByRole("combobox", { name: "Category" })
    fireEvent.keyDown(category, { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "__none__" }))
    expect(screen.getByRole("button", { name: /More options/ }).textContent).toContain("1 changed")
    await flushDebounce()

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toMatchObject({ category: "__none__", categoryFromSource: false, tagsFromSource: true })
  })

  it("starts with the category and the tags of the source, turns that off for the category the user picks and for the tags, and drops a picked category with the target", async () => {
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(1))
    expect(summaries[0]).toMatchObject({ category: "", categoryFromSource: true, tags: [], tagsFromSource: true })
    openMoreOptions()
    expect(screen.getByRole("button", { name: /More options/ }).textContent).not.toContain("changed")

    fireEvent.keyDown(screen.getByRole("combobox", { name: "Category" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "tv" }))
    fireEvent.click(screen.getByRole("switch", { name: "Keep the tags of the source" }))
    expect(screen.getByLabelText("Tags")).toBeTruthy()
    expect(screen.getByRole("button", { name: /More options/ }).textContent).toContain("2 changed")
    await flushDebounce()
    await waitFor(() => expect(summaries.at(-1)).toMatchObject({ category: "tv", categoryFromSource: false, tagsFromSource: false }))

    await pickTarget("crossbox")
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toContain("No category")
    await flushDebounce()
    await waitFor(() => expect(summaries.at(-1)).toMatchObject({ targetInstanceId: 3, category: "", categoryFromSource: false }))
  })

  it("opens with the Transfer defaults, reads them once, and counts the options that differ from them", async () => {
    defaults = { ...defaults, targetInstanceId: 2, after: "keepFiles", tags: ["moved"], way: "bittorrent" }
    const queryClient = newQueryClient()
    renderDialog(queryClient)
    expect(document.activeElement?.getAttribute("role")).toBe("dialog")
    await screen.findByRole("combobox", { name: "Target instance" })
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(1))
    expect(summaries[0]).toMatchObject({ targetInstanceId: 2, after: "keepFiles", tags: ["moved"], tagsFromSource: true, way: "bittorrent" })
    expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("homelab")
    expect(screen.getByRole("button", { name: /More options/ }).textContent).not.toContain("changed")

    openMoreOptions()
    fireEvent.click(screen.getByRole("switch", { name: "Leave the torrent stopped on the target" }))
    expect(screen.getByRole("button", { name: /More options/ }).textContent).toContain("1 changed")

    cleanup()
    renderDialog(queryClient)
    await screen.findByRole("combobox", { name: "Target instance" })
    expect(defaultsReads).toBe(1)
  })

  it("shows no form and starts nothing when the Transfer defaults fail to load, and loads them on Retry", async () => {
    let fail = true
    defaults = { ...defaults, targetInstanceId: 2, after: "keepFiles" }
    server.use(http.get("*/api/transfers/defaults", () => {
      defaultsReads++
      return fail ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : HttpResponse.json(defaults)
    }))
    renderDialog()
    await screen.findByText("This section did not load.")
    expect(screen.queryByRole("combobox", { name: "Target instance" })).toBeNull()
    expect(startButton().disabled).toBe(true)

    fail = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("combobox", { name: "Target instance" })
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(1))
    expect(summaries[0]).toMatchObject({ targetInstanceId: 2, after: "keepFiles" })
  })

  it("shows a failed read of the instances with Try again", async () => {
    let fail = true
    server.use(http.get("*/api/instances", () =>
      fail ? HttpResponse.json({ error: "down" }, { status: 500 }) : HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])))
    renderDialog()
    await screen.findByText("This section did not load.")
    expect(screen.queryByRole("combobox", { name: "Target instance" })).toBeNull()

    fail = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByRole("combobox", { name: "Target instance" })
  })

  it("keeps the saved category when the user picks a target in place of the source", async () => {
    defaults = { ...defaults, targetInstanceId: 1, category: "films", categoryFromSource: false }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(1))
    expect(summaries[0]).toMatchObject({ targetInstanceId: 2, category: "films", categoryFromSource: false })
  })

  it("asks for a target when the default target is the source", async () => {
    defaults = { ...defaults, targetInstanceId: 1 }
    renderDialog()
    const trigger = await screen.findByRole("combobox", { name: "Target instance" })
    await waitFor(() => expect(defaultsReads).toBe(1))
    expect(trigger.textContent).toContain("Select an instance")
    expect(summaryText()).toContain("Select a target instance to see the summary.")
  })

  it("leaves the cross-seeds on the source when the switch is off, and says that they stay", async () => {
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(summaries).toHaveLength(1))
    expect(summaries[0]).toMatchObject({ leaveCrossSeeds: false })
    openMoreOptions()
    const moveCrossSeeds = screen.getByRole("switch", { name: "Move its cross-seeds too" })
    expect(moveCrossSeeds.getAttribute("aria-checked")).toBe("true")

    summary = { ...summary, members: summary.members.slice(0, 1), crossSeedsLeft: 1 }
    fireEvent.click(moveCrossSeeds)
    expect(screen.getByRole("button", { name: /More options/ }).textContent).toContain("1 changed")
    await flushDebounce()
    await waitFor(() => expect(summaries.at(-1)).toMatchObject({ leaveCrossSeeds: true }))
    await waitFor(() => expect(summaryText()).toContain("1 cross-seed stays on seedbox, because \"Move its cross-seeds too\" is off."))
    expect(within(screen.getByRole("dialog")).queryAllByRole("alert")).toEqual([])

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toMatchObject({ leaveCrossSeeds: true })
  })

  it.each([
    { name: "a linked cross-seed", left: 1, atPath: 0,
      notes: ["1 cross-seed stays on seedbox, because \"Move its cross-seeds too\" is off. It keeps its own files through hardlinks."] },
    { name: "a cross-seed at the same path beside a linked one", left: 2, atPath: 1,
      notes: [
        "1 cross-seed stays on seedbox, because \"Move its cross-seeds too\" is off. It keeps its own files through hardlinks.",
        "1 cross-seed stays on seedbox, because \"Move its cross-seeds too\" is off. It shares files at the same path, so the files stay on seedbox, " +
          "and qui does not remove them when the cross-seed leaves. A cross-seed on hardlinks or reflinks avoids this.",
      ] },
  ])("says which files stay for $name", async ({ left, atPath, notes }) => {
    summary = { ...summary, way: "local", members: summary.members.slice(0, 1), crossSeedsLeft: left, crossSeedsLeftAtPath: atPath }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(summaryText()).toContain(notes[0]))
    expect(figure("Way")).toBe("Link or copy on qui's disk")
    for (const note of notes) expect(summaryText()).toContain(note)
    expect(summaryText()).not.toContain("leave seedbox")
  })

  it("says how many files are already on the target from an earlier Transfer", async () => {
    summary = { ...summary, members: summary.members.slice(0, 1), linkedFiles: 2 }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(summaryText()).toContain("2 files are already on homelab from an earlier Transfer. qui links them there, or copies a file whose link fails."))
  })

  it("names only the cross-seeds that stay when the files stay on the source anyway", async () => {
    defaults = { ...defaults, after: "keepFiles" }
    summary = { ...summary, members: summary.members.slice(0, 1), crossSeedsLeft: 2, crossSeedsLeftAtPath: 1 }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(summaryText()).toContain("2 cross-seeds stay on seedbox, because \"Move its cross-seeds too\" is off."))
    expect(summaryText()).not.toContain("hardlinks")
  })

  it("offers the save path of the source, which empties and locks the save path field in place", async () => {
    renderDialog()
    await pickTarget("homelab")
    openMoreOptions()
    const savePath = screen.getByRole<HTMLInputElement>("textbox", { name: /^Save path/ })
    fireEvent.change(savePath, { target: { value: "/data/new" } })
    await flushDebounce()
    await waitFor(() => expect(summaries.at(-1)).toMatchObject({ savePath: "/data/new", savePathFromSource: false }))

    fireEvent.click(screen.getByRole("switch", { name: "Keep the save path of the source" }))

    expect(savePath.value).toBe("")
    expect(savePath.disabled).toBe(true)
    expect(savePath.placeholder).toBe("Same as on the source")
    expect(screen.getByRole("button", { name: /More options/ }).textContent).toContain("1 changed")
    await flushDebounce()
    await waitFor(() => expect(summaries.at(-1)).toMatchObject({ savePath: "", savePathFromSource: true }))
    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toMatchObject({ savePath: "", savePathFromSource: true })
  })

  it("names the categories that the target gets", async () => {
    summary = { ...summary, newCategories: ["tv", "tv/4k"] }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(summaryText()).toContain("New categories on homelab: tv, tv/4k"))
  })

  it("renders nothing more while the form stays as it is", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })
    queryClient.setQueryData(["instance-metadata", 2], { categories: { tv: { name: "tv", savePath: "" } }, tags: [] })
    renderDialog(queryClient)
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(figure("Torrents")).toBe("2"))
    const settled = commits
    await act(() => vi.advanceTimersByTimeAsync(500))
    expect(commits).toBe(settled)
  })

  it("leaves the next dialog open when the answer of a start comes after the user closed this one", async () => {
    let answer = () => {}
    const held = new Promise<void>(resolve => { answer = resolve })
    server.use(http.post("*/api/transfers", async ({ request }) => {
      starts.push(await request.json() as TransferRequest)
      await held
      return HttpResponse.json({ id: 5 }, { status: 202 })
    }))
    const onOpenChange = renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))

    cleanup()
    answer()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("The Transfer of Show.S01.1080p-GRP waits for its turn.", expect.anything()))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
  })

  it("locks Close, Escape, and outside clicks while Start is in flight, then closes and clears selection on success", async () => {
    let answer = () => {}
    const held = new Promise<void>(resolve => { answer = resolve })
    server.use(http.post("*/api/transfers", async ({ request }) => {
      starts.push(await request.json() as TransferRequest)
      await held
      return HttpResponse.json({ id: 5 }, { status: 202 })
    }))
    const onOpenChange = renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))

    fireEvent.click(startButton())
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))

    const busyStart = screen.getByRole<HTMLButtonElement>("button", { name: "Starting…" })
    expect(busyStart.disabled).toBe(true)
    expect(busyStart.getAttribute("aria-busy")).toBe("true")
    const closeButtons = screen.getAllByRole<HTMLButtonElement>("button", { name: "Close" })
    expect(closeButtons.length).toBeGreaterThanOrEqual(2)
    for (const button of closeButtons) {
      expect(button.disabled).toBe(true)
      fireEvent.click(button)
    }
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
    expect(starts).toHaveLength(1)

    act(() => answer())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onStarted).toHaveBeenCalledOnce()
  })

  it("unlocks the dialog when Start fails", async () => {
    let fail = () => {}
    const held = new Promise<void>(resolve => { fail = resolve })
    server.use(http.post("*/api/transfers", async ({ request }) => {
      starts.push(await request.json() as TransferRequest)
      await held
      return HttpResponse.json({ error: "target unreachable" }, { status: 500 })
    }))
    const onOpenChange = renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))

    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    for (const button of screen.getAllByRole<HTMLButtonElement>("button", { name: "Close" })) {
      expect(button.disabled).toBe(true)
    }

    act(() => fail())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed: target unreachable"))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
    for (const button of screen.getAllByRole<HTMLButtonElement>("button", { name: "Close" })) {
      expect(button.disabled).toBe(false)
    }
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("shows made-up names in incognito mode, and hides the reason of a refusal", async () => {
    incognito.on = true
    summary = { ...summary, newCategories: ["private-tv"] }
    const onOpenChange = renderDialog()
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain(fakeName("aaaa"))
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(summaryText()).toContain("Copy over SFTP"))
    expect(summaryText()).toContain(fakeName("bbbb"))
    expect(summaryText()).toContain("New category on homelab:")
    expect(dialog.textContent).not.toContain("Show.S01")
    expect(dialog.textContent).not.toContain("private-tv")
    expect(dialog.textContent).not.toContain("/srv/")
    expect(dialog.textContent).not.toContain("/seed/")

    fireEvent.click(startButton())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(toast.success.mock.calls[0][0]).toContain(fakeName("aaaa"))

    refusal = "Only complete torrents can move, and Show.S01.1080p-GRP is not complete."
    await pickTarget("crossbox")
    await flushDebounce()
    await waitFor(() => expect(summaryText()).toContain("Hidden in incognito mode"))
    expect(summaryText()).not.toContain("Show.S01")
  })

  it("masks the Category list and selected category in incognito mode while starting the Transfer with the real category", async () => {
    incognito.on = true
    const planted = "planted-private-cat"
    const fakeCategory = renderHook(() => useIncognito()).result.current.category(planted)
    server.use(http.get("*/api/instances/:id/categories", () => HttpResponse.json({ [planted]: { name: planted, savePath: "" } })))
    renderDialog()
    await pickTarget("homelab")
    openMoreOptions()

    const category = screen.getByRole("combobox", { name: "Category" })
    fireEvent.keyDown(category, { key: "Enter" })
    const option = await screen.findByRole("option", { name: fakeCategory })
    expect(document.body.textContent).not.toContain(planted)

    fireEvent.click(option)
    expect(category.textContent).toContain(fakeCategory)
    expect(document.body.textContent).not.toContain(planted)
    await flushDebounce()

    await waitFor(() => expect(summaries.at(-1)).toMatchObject({ category: planted, categoryFromSource: false }))
    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toMatchObject({ category: planted, categoryFromSource: false })
  })

  it.each([
    ["upright", "sheet-content"],
    ["tablet", "dialog-content"],
  ] as const)("opens as %s panel on a %s screen without focusing a text input", async (screenKind, slot) => {
    stubPhone(screenKind)
    renderDialog()
    const dialog = await screen.findByRole("dialog")
    expect(dialog.getAttribute("data-slot")).toBe(slot)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement?.tagName).not.toBe("INPUT")
  })
})
