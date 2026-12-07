/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, waitFor } from "@testing-library/react"
import { isValidElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import type { TransferBatch } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferBatchToasts } from "./TransferBatchToasts"

const toast = vi.hoisted(() => ({ loading: vi.fn(), success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const navigate = vi.hoisted(() => vi.fn())
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }))
vi.mock("@/lib/boot-defer", () => ({ useBootDeferred: () => true }))

let batches: TransferBatch[]
let stops: string[]
let dismissed: string[]

const batch = (part: Partial<TransferBatch>): TransferBatch => ({
  id: 4, sourceInstanceId: 1, targetInstanceId: 2, total: 300, planned: 120, started: 110, transfers: 70, skipped: [], running: true,
  stopped: false, startedAt: "2026-12-07T10:00:00Z", endedAt: null, ...part,
})

beforeEach(() => {
  vi.clearAllMocks()
  batches = []
  stops = []
  dismissed = []
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.get("*/api/transfers/batches", () => HttpResponse.json({ batches })),
    http.post("*/api/transfers/batches/:id/stop", ({ params }) => {
      stops.push(String(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete("*/api/transfers/batches/:id", ({ params }) => {
      dismissed.push(String(params.id))
      batches = []
      return new HttpResponse(null, { status: 204 })
    })
  )
})

function renderToasts() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><TransferBatchToasts /></QueryClientProvider>)
  return queryClient
}

const text = (node: ReactNode) => isValidElement(node) || Array.isArray(node) ? renderToStaticMarkup(<>{node}</>).replace(/<[^>]+>/g, "|") : String(node)

describe("the message of a Transfer batch", () => {
  it("counts the planned torrents with a Stop button while the batch plans, also after a reload", async () => {
    batches = [batch({})]
    renderToasts()

    await waitFor(() => expect(toast.loading).toHaveBeenCalled())
    const [title, options] = toast.loading.mock.lastCall!
    expect(title).toBe("Planned 120 of 300")
    expect(options).toMatchObject({ id: "transfer-batch-4", duration: Infinity })
    await waitFor(() => expect(toast.loading.mock.lastCall![1].description).toBe("Transfers from seedbox to homelab"))
    toast.loading.mock.lastCall![1].action.onClick({ preventDefault: () => {} })
    await waitFor(() => expect(stops).toEqual(["4"]))
  })

  it("ends with the counts and the reasons, and goes away for good when closed or timed out", async () => {
    batches = [batch({ running: false, stopped: true, planned: 290, started: 280, transfers: 180, endedAt: "2026-12-07T10:05:00Z",
      skipped: [
        { kind: "incomplete", reason: "The torrent is not complete.", torrents: 10 },
        { kind: "refused", reason: "Already on the target: homelab has this torrent.", torrents: 2 },
        { kind: "other", reason: "", torrents: 3 },
      ] })]
    renderToasts()

    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    const [title, options] = toast.warning.mock.lastCall!
    expect(title).toBe("280 torrents started")
    expect(text(options.description)).toBe("|In 180 Transfers||10 skipped: The torrent is not complete.||" +
      "2 skipped: Already on the target: homelab has this torrent.||3 skipped: Other reasons. The qui log names each torrent.||Stopped before 10 torrents|")
    expect(toast.loading).not.toHaveBeenCalled()

    expect(options.duration).toBe(20_000)
    options.action.onClick()
    expect(navigate).toHaveBeenCalledWith({ to: "/transfers" })
    expect(dismissed).toEqual([])
    options.onAutoClose()
    options.onDismiss()
    await waitFor(() => expect(dismissed).toEqual(["4"]))
    await waitFor(() => expect(toast.dismiss).toHaveBeenCalledWith("transfer-batch-4"))
  })

  it("warns when qui restarts before the batch plans each torrent", async () => {
    batches = [batch({})]
    const queryClient = renderToasts()
    await waitFor(() => expect(toast.loading).toHaveBeenCalled())

    batches = []
    await queryClient.refetchQueries({ queryKey: ["transfers", "batches"] })

    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    const [title, options] = toast.warning.mock.lastCall!
    expect(title).toBe("qui restarted while it planned the Transfers")
    expect(options).toMatchObject({ id: "transfer-batch-4", duration: Infinity })
    expect(text(options.description)).toBe("|Stopped before 180 torrents||Tick the torrents again to start their Transfers.|")
    expect(toast.dismiss).not.toHaveBeenCalled()
  })
})
