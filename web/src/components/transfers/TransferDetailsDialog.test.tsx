/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, delay, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { TransferDetail, TransferList, TransferRow } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferDetailsDialog } from "./TransferDetailsDialog"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

function row(edit: Partial<TransferRow>): TransferRow {
  return {
    id: 2, kind: "transfer", way: "sftp", state: "failed", startedBy: "user", ruleId: null, ruleName: "",
    sourceInstanceId: 1, targetInstanceId: 2, hash: "aaaa", name: "Film.2019.2160p-ABC", torrents: 1, size: 0,
    after: "removeWithFiles", leaveStopped: false, retryAt: null, failureClass: "permanent", failureReason: "A file on the target does not match.",
    createdAt: "2026-11-17T10:00:00Z", finishedAt: "2026-11-17T11:00:00Z", hints: [], step: "", progress: null,
    ...edit,
  }
}

let requests: string[]
let detailAnswer: () => Promise<void>

function detailOf(transfer: TransferRow): TransferDetail {
  return {
    ...transfer,
    steps: [{ name: "start", at: "2026-11-17T10:00:00Z", detail: "" }],
    log: [],
    members: [{ hash: "aaaa", name: "Film.2019.2160p-ABC", targetInstanceId: 2, savePath: "/srv/movies", category: "", tags: [] }],
  }
}

function renderDialog(transfer: TransferRow) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const list: TransferList = { rows: [transfer], counts: { active: 0, waiting: 0, finished: 0, failed: 1 } }
  queryClient.setQueryData(["transfers", "list", "all", 0, 50], list)
  server.use(http.get("*/api/transfers/:id", async () => {
    await detailAnswer()
    return HttpResponse.json(detailOf(transfer))
  }))
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <TransferDetailsDialog transferId={transfer.id} onClose={vi.fn()} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  requests = []
  detailAnswer = () => Promise.resolve()
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.post("*/api/transfers/:id/retry", ({ params }) => {
      requests.push(`retry ${params.id}`)
      return HttpResponse.json({ id: 10 }, { status: 202 })
    }),
    http.post("*/api/transfers/:id/cancel", ({ params }) => {
      requests.push(`cancel ${params.id}`)
      return new HttpResponse(null, { status: 202, headers: { "Content-Length": "0" } })
    })
  )
})

describe("TransferDetailsDialog", () => {
  it("shows the name, the state, and the overview of the list row before the details answer", async () => {
    detailAnswer = () => delay("infinite")
    renderDialog(row({}))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByText("Film.2019.2160p-ABC")).not.toBeNull()
    expect(within(dialog).getByText("A file on the target does not match.")).not.toBeNull()
    expect(within(dialog).queryByText("Loading the Transfer…")).toBeNull()
    expect(within(dialog).getByRole("tab", { name: "Torrents" })).not.toBeNull()
  })

  it("retries a failed Transfer from the details", async () => {
    renderDialog(row({}))
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))

    await waitFor(() => expect(requests).toEqual(["retry 2"]))
    expect(toast.success).toHaveBeenCalledWith("The Transfer runs again.")
  })

  it("asks before it cancels a Transfer that still runs", async () => {
    renderDialog(row({ state: "copying", failureReason: "", failureClass: "", finishedAt: null }))
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    expect(requests).toEqual([])

    fireEvent.click(await screen.findByRole("button", { name: "Cancel the Transfer" }))
    await waitFor(() => expect(requests).toEqual(["cancel 2"]))
  })

  it("shows Cancelling and offers no second cancel once the cancel was sent, while the Transfer still runs", async () => {
    renderDialog(row({ state: "copying", failureReason: "", failureClass: "", finishedAt: null }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the Transfer" }))

    const sent = await screen.findByRole<HTMLButtonElement>("button", { name: "Cancelling…" })
    expect(sent.disabled).toBe(true)
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
  })
})
