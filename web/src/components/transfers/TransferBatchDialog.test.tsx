/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { useIncognito } from "@/lib/incognito"
import type { ActionTarget } from "@/lib/torrent-selection"
import type { TransferBatchRequest, TransferBatchSummary, TransferDefaults } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"
import { makeTorrent } from "@/test/mockTorrent"

import { TransferBatchDialog } from "./TransferBatchDialog"

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const GiB = 1024 * 1024 * 1024

let summary: TransferBatchSummary
let refusal: string | null
let summaries: TransferBatchRequest[]
let starts: TransferBatchRequest[]
let plans: number
let startDelay: Promise<void> | null
let defaults: TransferDefaults

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.clearAllMocks()
  summary = {
    torrents: 3, bytes: 12 * GiB, bytesKnown: true, way: "local", free: 100 * GiB, freeKnown: true, freeAt: "/downloads", otherFolders: false,
    noFileAccess: false, linkedTorrents: 0,
  }
  refusal = null
  summaries = []
  starts = []
  plans = 0
  startDelay = null
  defaults = {
    targetInstanceId: null, savePath: "", savePathFromSource: false, category: "", categoryFromSource: true, tags: [], tagsFromSource: true,
    leaveCrossSeeds: false, after: "removeWithFiles", leaveStopped: false, way: "auto",
  }
  server.use(
    http.get("*/api/transfers/defaults", () => HttpResponse.json(defaults)),
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }, { id: 3, name: "nas" }])),
    http.get("*/api/instances/:id/categories", () => HttpResponse.json({})),
    http.get("*/api/instances/:id/tags", () => HttpResponse.json([])),
    http.post("*/api/transfers/summary", () => {
      plans++
      return HttpResponse.json({}, { status: 500 })
    }),
    http.post("*/api/transfers/batches/summary", async ({ request }) => {
      summaries.push(await request.json() as TransferBatchRequest)
      return refusal ? HttpResponse.json({ error: refusal }, { status: 409 }) : HttpResponse.json(summary)
    }),
    http.post("*/api/transfers/batches", async ({ request }) => {
      starts.push(await request.json() as TransferBatchRequest)
      await startDelay
      return HttpResponse.json({ id: 1, running: true }, { status: 202 })
    })
  )
})

afterEach(() => {
  incognito.on = false
  cleanup()
  vi.useRealTimers()
})

const flushDebounce = () => act(() => vi.advanceTimersByTimeAsync(400))
const flushPoll = () => act(() => vi.advanceTimersByTimeAsync(2000))

const hashes = ["a", "b", "c"].map(digit => digit.repeat(40))

const actionTarget: ActionTarget = {
  kind: "ticks", hashes, count: 3, previewTorrents: hashes.map(hash => makeTorrent({ hash })),
}

function renderDialog(target: ActionTarget = actionTarget) {
  const onOpenChange = vi.fn()
  const onStarted = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TransferBatchDialog open onOpenChange={onOpenChange} onStarted={onStarted} sourceInstanceId={1} actionTarget={target} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return { onOpenChange, onStarted, view, client }
}

async function pickTarget(name: string) {
  const trigger = await screen.findByRole("combobox", { name: "Target instance" })
  fireEvent.keyDown(trigger, { key: "Enter" })
  fireEvent.click(await screen.findByRole("option", { name }))
}

const panel = () => document.querySelector<HTMLElement>("section[aria-labelledby='transfer-batch-summary-title']")!
const figure = (label: string) =>
  Array.from(panel().querySelectorAll("dt")).find(term => term.textContent === label)?.nextElementSibling?.textContent ?? null
const startButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start Transfer" })

describe("the Transfer dialog of a batch", () => {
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

  it("opens with the Transfer defaults, and starts the batch with them", async () => {
    defaults = { ...defaults, targetInstanceId: 3, after: "keepFiles", savePathFromSource: true, leaveCrossSeeds: true }
    renderDialog()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("nas"))
    await flushDebounce()
    await waitFor(() => expect(figure("Torrents")).toBe("3"))
    expect(screen.getByRole("button", { name: /More options/ }).textContent).not.toContain("changed")

    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toMatchObject({ targetInstanceId: 3, after: "keepFiles", savePathFromSource: true, leaveCrossSeeds: true, hashes })
  })

  it("sums up the ticked torrents without a plan for each, and starts the batch with the Action target", async () => {
    const { onOpenChange, onStarted } = renderDialog()
    expect(await screen.findByText("From seedbox")).toBeTruthy()
    expect(panel().textContent).toContain("Select a target instance to see the summary.")
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(figure("Torrents")).toBe("3"))
    expect(figure("Unique size")).toBe("12 GiB")
    expect(figure("Way")).toBe("Link or copy on qui's disk")
    expect(figure("Free on the target")).toBe("100 GiB")
    expect(panel().textContent).toContain("homelab creates each category that it lacks.")
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({ sourceInstanceId: 1, targetInstanceId: 2, hashes, selectAll: false })

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toEqual({
      sourceInstanceId: 1, targetInstanceId: 2, hashes, selectAll: false, savePath: "", savePathFromSource: false,
      category: "", categoryFromSource: true, tags: [], tagsFromSource: true, leaveCrossSeeds: false, after: "removeWithFiles", leaveStopped: false, way: "auto",
    })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onStarted).toHaveBeenCalledOnce()
    expect(plans).toBe(0)
    expect(summaries).toHaveLength(1)
  })

  it("sums up and starts a Select all with the filter, so that qui counts the rows that the browser did not load", async () => {
    summary = { ...summary, torrents: 4800, bytes: 900 * GiB }
    const selectAll: ActionTarget = {
      kind: "selectAll", count: 4800, previewTorrents: hashes.map(hash => makeTorrent({ hash })),
      selectAll: { filters: { status: [], excludeStatus: [], categories: ["films"], excludeCategories: ["films/cam"], tags: [], excludeTags: [], trackers: [],
        excludeTrackers: [], expr: "", expandedCategories: ["films", "films/hd"], expandedExcludeCategories: ["films/cam", "films/cam/old"] },
      search: "harbor", excludeHashes: [hashes[0]] },
    }
    renderDialog(selectAll)
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(figure("Torrents")).toBe("4800"))
    expect(figure("Unique size")).toBe("900 GiB")
    const sent = { hashes: [], selectAll: true, search: "harbor", excludeHashes: [hashes[0]], filters: expect.objectContaining({ categories: ["films", "films/hd"],
      excludeCategories: ["films/cam", "films/cam/old"] }) }
    expect(summaries).toEqual([expect.objectContaining(sent)])
    expect(JSON.stringify(summaries[0])).not.toContain("expanded")

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toEqual([expect.objectContaining({ ...sent, sourceInstanceId: 1, targetInstanceId: 2 })]))
  })

  it("shows the refusal of qui and keeps Start off", async () => {
    refusal = "Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on homelab."
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await screen.findByText("qui does not start this Transfer: Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on homelab.")
    expect(startButton().disabled).toBe(true)
  })

  it("shows no size before qui knows the Unique size, and warns next to Start only on the Unique size", async () => {
    summary = { ...summary, bytesKnown: false, bytes: 0, free: 1 * GiB }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await waitFor(() => expect(figure("Free on the target")).toBe("1 GiB"))
    expect(figure("Unique size")).toBe("")
    expect(within(screen.getByRole("dialog")).queryAllByRole("alert")).toEqual([])
    expect(startButton().disabled).toBe(false)

    summary = { ...summary, bytesKnown: true, bytes: 12 * GiB }
    await flushPoll()
    await waitFor(() => expect(figure("Unique size")).toBe("12 GiB"))
    expect(within(screen.getByRole("dialog")).getAllByRole("alert").map(alert => alert.textContent))
      .toEqual(["The target has less free space than the Transfer needs."])
  })

  it("names the folder of the free space when torrents can land in other folders", async () => {
    summary = { ...summary, otherFolders: true }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await screen.findByText(
      "Free space at /downloads. Some torrents may land in other folders. At its turn, each Transfer checks the free space at the top folder " +
        "that its torrents share, when qui can read it. A disk mounted below that folder is not checked."
    )
  })

  it("says how many torrents link to files that an earlier Transfer put on the target", async () => {
    summary = { ...summary, linkedTorrents: 2 }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()

    await screen.findByText("An earlier Transfer put the files of 2 torrents on homelab, so qui links to the files that are still there where it can, and copies the rest.")

    summary = { ...summary, linkedTorrents: 0 }
    await pickTarget("nas")
    expect(screen.queryByText("torrents on nas", { exact: false })).toBeNull()
    await flushDebounce()
    await waitFor(() => expect(screen.queryByText("from an earlier Transfer", { exact: false })).toBeNull())
  })

  it("names the target of the shown summary in the warning about file access", async () => {
    summary = { ...summary, noFileAccess: true }
    renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await screen.findByText("qui cannot see the files on homelab", { exact: false })

    summary = { ...summary, noFileAccess: false }
    await pickTarget("nas")
    expect(screen.queryByText("qui cannot see the files on nas", { exact: false })).toBeNull()
    await flushDebounce()
    await waitFor(() => expect(screen.queryByText("qui cannot see the files", { exact: false })).toBeNull())
  })

  it("locks Close, Escape, and outside clicks while Start is in flight, then closes and clears selection on success", async () => {
    let answer = () => {}
    startDelay = new Promise(resolve => { answer = resolve })
    const { onOpenChange, onStarted } = renderDialog()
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

  it("unlocks the batch dialog when Start fails", async () => {
    let fail = () => {}
    const held = new Promise<void>(resolve => { fail = resolve })
    server.use(http.post("*/api/transfers/batches", async ({ request }) => {
      starts.push(await request.json() as TransferBatchRequest)
      await held
      return HttpResponse.json({ error: "another batch runs" }, { status: 409 })
    }))
    const { onOpenChange, onStarted } = renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))

    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    for (const button of screen.getAllByRole<HTMLButtonElement>("button", { name: "Close" })) {
      expect(button.disabled).toBe(true)
    }

    act(() => fail())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Failed: another batch runs"))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onStarted).not.toHaveBeenCalled()
    for (const button of screen.getAllByRole<HTMLButtonElement>("button", { name: "Close" })) {
      expect(button.disabled).toBe(false)
    }
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("leaves the selection and a new dialog alone when a Start that the user left ends later", async () => {
    let answer = () => {}
    startDelay = new Promise(resolve => { answer = resolve })
    const { onOpenChange, onStarted, view, client } = renderDialog()
    await pickTarget("homelab")
    await flushDebounce()
    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))

    view.unmount()
    answer()
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(onStarted).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
