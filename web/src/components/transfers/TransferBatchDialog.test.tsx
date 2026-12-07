/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { ActionTarget } from "@/lib/torrent-selection"
import type { TransferBatchRequest, TransferBatchSummary } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"
import { makeTorrent } from "@/test/mockTorrent"

import { TransferBatchDialog } from "./TransferBatchDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const GiB = 1024 * 1024 * 1024

let summary: TransferBatchSummary
let refusal: string | null
let summaries: TransferBatchRequest[]
let starts: TransferBatchRequest[]
let plans: number

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  summary = { torrents: 3, bytes: 12 * GiB, way: "local", free: 100 * GiB, freeKnown: true, noFileAccess: false }
  refusal = null
  summaries = []
  starts = []
  plans = 0
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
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
      return HttpResponse.json({ id: 1, running: true }, { status: 202 })
    })
  )
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const actionTarget: ActionTarget = {
  kind: "ticks", hashes: ["aaaa", "bbbb", "cccc"], count: 3, previewTorrents: ["aaaa", "bbbb", "cccc"].map(hash => makeTorrent({ hash })),
}

function renderDialog() {
  const onOpenChange = vi.fn()
  const onStarted = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TransferBatchDialog open onOpenChange={onOpenChange} onStarted={onStarted} sourceInstanceId={1} actionTarget={actionTarget} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return { onOpenChange, onStarted }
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
  it("sums up the ticked torrents without a plan for each, and starts the batch with the Action target", async () => {
    const { onOpenChange, onStarted } = renderDialog()
    expect(screen.getByText("3 torrents")).toBeTruthy()
    expect(panel().textContent).toContain("Select a target instance to see the summary.")
    await pickTarget("homelab")

    await waitFor(() => expect(figure("Torrents")).toBe("3"))
    expect(figure("Size")).toBe("12 GiB")
    expect(figure("Way")).toBe("Copy on qui's disk")
    expect(figure("Free on the target")).toBe("100 GiB")
    expect(panel().textContent).toContain("homelab creates each category that it lacks.")
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({ sourceInstanceId: 1, targetInstanceId: 2, hashes: ["aaaa", "bbbb", "cccc"], selectAll: false })

    await waitFor(() => expect(startButton().disabled).toBe(false))
    fireEvent.click(startButton())
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(starts[0]).toEqual({
      sourceInstanceId: 1, targetInstanceId: 2, hashes: ["aaaa", "bbbb", "cccc"], selectAll: false, savePath: "", savePathFromSource: false,
      category: "", categoryFromSource: true, tags: [], tagsFromSource: true, leaveCrossSeeds: false, after: "removeWithFiles", leaveStopped: false, way: "auto",
    })
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onStarted).toHaveBeenCalledOnce()
    expect(plans).toBe(0)
    expect(summaries).toHaveLength(1)
  })

  it("warns next to Start when the target has less free space than the torrents need", async () => {
    summary = { ...summary, free: 1 * GiB }
    renderDialog()
    await pickTarget("homelab")

    await waitFor(() => expect(figure("Free on the target")).toBe("1 GiB"))
    expect(within(screen.getByRole("dialog")).getAllByRole("alert").map(alert => alert.textContent))
      .toEqual(["The target has less free space than the Transfer needs."])
  })

  it("shows the refusal of qui and keeps Start off", async () => {
    refusal = "Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on homelab."
    renderDialog()
    await pickTarget("homelab")

    await screen.findByText("qui does not start this Transfer: Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on homelab.")
    expect(startButton().disabled).toBe(true)
  })
})
