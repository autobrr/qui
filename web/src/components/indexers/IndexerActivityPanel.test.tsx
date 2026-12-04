/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import "@/i18n"
import { formatISOTimestamp, formatTimeOnly } from "@/lib/dateTimeUtils"
import type { IndexerActivityStatus } from "@/types"

const mocks = vi.hoisted(() => ({
  status: { cooldownIndexers: [] } as IndexerActivityStatus,
  formatters: {
    formatISOTimestamp: (iso: string) => formatISOTimestamp(iso, { timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }),
    formatTimeOnly: (timestamp: number, seconds?: boolean) => formatTimeOnly(timestamp, { timezone: "UTC", timeFormat: "24h", dateFormat: "iso" }, seconds),
  },
}))

vi.mock("@/lib/api", () => ({ api: { getIndexerActivityStatus: () => Promise.resolve(mocks.status) } }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({ useDateTimeFormatters: () => mocks.formatters }))

import { IndexerActivityPanel } from "./IndexerActivityPanel"

describe("IndexerActivityPanel", () => {
  it("names each kind of wait", async () => {
    const until = "2026-12-01T12:00:00.000Z"
    mocks.status = {
      cooldownIndexers: [
        { indexerId: 1, indexerName: "Alder", cooldownEnd: until, kind: "prowlarr_unavailable", scopes: ["query", "grab"] },
        { indexerId: 2, indexerName: "Birch", cooldownEnd: until, kind: "prowlarr_query_limit", scopes: ["query"] },
        { indexerId: 3, indexerName: "Cedar", cooldownEnd: until, kind: "rate_limit", scopes: ["grab"] },
      ],
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IndexerActivityPanel />
      </QueryClientProvider>
    )

    expect(await screen.findByText("Unavailable in Prowlarr until 2026-12-01 12:00")).toBeTruthy()
    expect(screen.getByText("Prowlarr query limit reached")).toBeTruthy()
    expect(screen.getByText("Rate limited")).toBeTruthy()
    expect(screen.queryByText(/Disabled/)).toBeNull()
  })

  it("shows one row per search with its priority, start and progress, and its indexers when opened", async () => {
    const task = (taskId: number, indexerName: string) => ({ jobId: 7, taskId, indexerId: taskId, indexerName, priority: "interactive", createdAt: "2026-12-01T12:00:00.000Z", isRss: false })
    mocks.status = {
      cooldownIndexers: [],
      scheduler: {
        inFlightTasks: [task(1, "Alder")],
        queuedTasks: [task(2, "Birch")],
        activeJobs: [{ jobId: 7, totalTasks: 3, completedTasks: 1 }],
        queueLength: 1,
        workerCount: 4,
        workersInUse: 1,
      },
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IndexerActivityPanel />
      </QueryClientProvider>
    )

    expect(await screen.findByText("Interactive search, started 12:00:00")).toBeTruthy()
    expect(screen.getByText("1 of 3 indexers done")).toBeTruthy()
    expect(screen.queryByText("Alder")).toBeNull()

    fireEvent.click(screen.getByText("Interactive search, started 12:00:00"))
    expect(screen.getByText("Alder")).toBeTruthy()
    expect(screen.getByText("Birch")).toBeTruthy()
  })

  it("lists every queued search after a tap on Show all", async () => {
    const queuedTasks = Array.from({ length: 12 }, (_, index) => ({
      jobId: index + 1,
      taskId: index + 1,
      indexerId: 1,
      indexerName: "Alder",
      priority: "background",
      createdAt: `2026-12-01T12:00:${String(index).padStart(2, "0")}.000Z`,
      isRss: false,
    }))
    mocks.status = {
      cooldownIndexers: [],
      scheduler: { queuedTasks, inFlightTasks: [], activeJobs: [], queueLength: 12, workerCount: 4, workersInUse: 0 },
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IndexerActivityPanel />
      </QueryClientProvider>
    )

    expect(await screen.findByText("Background search, started 12:00:09")).toBeTruthy()
    expect(screen.queryByText("Background search, started 12:00:11")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Show all 12" }))
    expect(screen.getByText("Background search, started 12:00:10")).toBeTruthy()
    expect(screen.getByText("Background search, started 12:00:11")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }))
    expect(screen.queryByText("Background search, started 12:00:11")).toBeNull()
  })
})
