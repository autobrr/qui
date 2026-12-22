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
import { stubPhone } from "@/test/stubPhone"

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
let detailAnswer: () => Promise<Response | void>

function detailOf(transfer: TransferRow): TransferDetail {
  return {
    ...transfer,
    steps: [{ name: "start", at: "2026-11-17T10:00:00Z", detail: "" }],
    log: [],
    members: [{ hash: "aaaa", name: "Film.2019.2160p-ABC", targetInstanceId: 2, savePath: "/srv/movies", sourceSavePath: "/data/movies", category: "", tags: [] }],
  }
}

function renderDialog(transfer: TransferRow, { listed = true } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const list: TransferList = { rows: [transfer], batchIds: [], counts: { active: 0, waiting: 0, finished: 0, failed: 1 } }
  if (listed) queryClient.setQueryData(["transfers", "list", "all", 0, 50], list)
  server.use(http.get("*/api/transfers/:id", async () => {
    return (await detailAnswer()) ?? HttpResponse.json(detailOf(transfer))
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
  it("shows the name, the state, and the overview of the list row before the details answer, and retries a failed Transfer from there", async () => {
    detailAnswer = () => delay("infinite")
    renderDialog(row({}))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByText("Film.2019.2160p-ABC")).not.toBeNull()
    expect(within(dialog).getByText("A file on the target does not match.")).not.toBeNull()
    expect(within(dialog).queryByText("Loading the Transfer…")).toBeNull()
    expect(within(dialog).getByRole("tab", { name: "Torrents" })).not.toBeNull()
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }))

    await waitFor(() => expect(requests).toEqual(["retry 2"]))
    expect(toast.success).toHaveBeenCalledWith("The Transfer runs again.")
  })

  it("shows only the error, not the loading text, when the details of a Transfer outside the list fail", async () => {
    detailAnswer = async () => HttpResponse.json({ error: "gone" }, { status: 500 })
    renderDialog(row({}), { listed: false })
    const dialog = await screen.findByRole("dialog")

    await within(dialog).findByRole("alert")
    expect(within(dialog).queryByText("Loading the Transfer…")).toBeNull()
  })

  it("asks before it cancels a Transfer that still runs, then shows Cancelling and offers no second cancel", async () => {
    renderDialog(row({ state: "copying", failureReason: "", failureClass: "", finishedAt: null }))
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
    expect(requests).toEqual([])
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the Transfer" }))
    await waitFor(() => expect(requests).toEqual(["cancel 2"]))

    const sent = await screen.findByRole<HTMLButtonElement>("button", { name: "Cancelling…" })
    expect(sent.disabled).toBe(true)
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull()
  })

  it.each([
    ["upright", true, "horizontal"],
    ["tablet", false, "vertical"],
  ] as const)("on a %s screen, renders a drawer (%s) with %s tabs and a close button", async (screenKind, asDrawer, orientation) => {
    stubPhone(screenKind)
    renderDialog(row({}))
    const dialog = await screen.findByRole("dialog")

    expect(dialog.hasAttribute("data-vaul-drawer")).toBe(asDrawer)
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeTruthy()
    expect(within(dialog).getByRole("tablist").getAttribute("aria-orientation")).toBe(orientation)
  })
})
