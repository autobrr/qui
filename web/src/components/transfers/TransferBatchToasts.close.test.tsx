/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import "@/i18n"
import { Toaster } from "@/components/ui/sonner"
import { forgetToasts } from "@/lib/toast-center"
import type { TransferBatch } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferBatchToasts } from "./TransferBatchToasts"

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }))
vi.mock("@/lib/boot-defer", () => ({ useBootDeferred: () => true }))

const planning: TransferBatch = {
  id: 4, sourceInstanceId: 1, targetInstanceId: 2, total: 300, planned: 120, started: 110, transfers: 70, skipped: [], running: true,
  stopped: false, startedAt: "2026-12-07T10:00:00Z", endedAt: null,
}

let batches: TransferBatch[]
let reads: number

beforeEach(() => {
  batches = [planning]
  reads = 0
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.get("*/api/transfers/batches", () => {
      reads++
      return HttpResponse.json({ boot: 1, batches })
    }),
    http.get("*/api/transfers", () => HttpResponse.json({
      rows: [], batchIds: batches.map(b => b.id), counts: { active: 0, waiting: 0, finished: 0, failed: 0 },
    }))
  )
})

afterEach(() => {
  act(() => forgetToasts())
})

it("keeps the message of a planning batch closed until the batch ends", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}><Toaster /><TransferBatchToasts /></QueryClientProvider>)

  const notice = (await screen.findByText("Planned 120 of 300")).closest<HTMLElement>("[role=status]")!
  fireEvent.click(within(notice).getByRole("button", { name: "Close" }))
  const closedAt = reads
  await waitFor(() => expect(reads).toBeGreaterThan(closedAt + 1), { timeout: 5000 })
  expect(screen.queryByText("Planned 120 of 300")).toBeNull()

  batches = [{ ...planning, running: false, planned: 300, started: 290, endedAt: "2026-12-07T10:05:00Z" }]
  expect(await screen.findByText("290 torrents started", undefined, { timeout: 5000 })).toBeTruthy()
})
