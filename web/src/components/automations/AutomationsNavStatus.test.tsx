/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"

import type { OrphanScanRun, OrphanScanSettings } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [
    { id: 1, isActive: true, reannounceSettings: { enabled: true }, capabilities: { read: true } },
    { id: 2, isActive: true, reannounceSettings: { enabled: true }, capabilities: { read: true } },
    { id: 3, isActive: false, reannounceSettings: { enabled: true }, capabilities: { read: true } },
    { id: 4, isActive: true, reannounceSettings: { enabled: false }, capabilities: { read: false } },
  ],
  listRuns: vi.fn(),
  getSettings: vi.fn(),
  trigger: vi.fn(),
}))

vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances }) }))
vi.mock("@/lib/api", () => ({ api: { listOrphanScanRuns: mocks.listRuns, getOrphanScanSettings: mocks.getSettings, triggerOrphanScan: mocks.trigger } }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, options?: { count?: number }) => options?.count === undefined ? key : `${key}:${options.count}` }),
}))

import { orphanScanRunsQueryOptions, useTriggerOrphanScan } from "@/hooks/useOrphanScan"

import { OrphanScanNavStatus, ReannounceNavStatus } from "./AutomationsNavStatus"

function OlderScansCard() {
  useQuery(orphanScanRunsQueryOptions(1, 25))
  const trigger = useTriggerOrphanScan(1)
  return <button type="button" onClick={() => trigger.mutate()}>Scan now</button>
}

function run(status: OrphanScanRun["status"]): OrphanScanRun {
  return {
    id: 1, instanceId: 1, status, triggeredBy: "manual", scanPathCount: 1, filesFound: 0, filesDeleted: 0, foldersDeleted: 0,
    bytesReclaimed: 0, truncated: false, startedAt: "2026-12-03T12:00:00Z", filesystemMode: "local", identityComplete: true,
    linkBaseDirCount: 0,
    filesKept: 0,
  }
}

function settings(instanceId: number, enabled: boolean): OrphanScanSettings {
  return { instanceId, enabled, gracePeriodMinutes: 10, ignorePaths: [], scanIntervalHours: 24, previewSort: "size_desc", maxFilesPerRun: 1000, autoCleanupEnabled: false, autoCleanupMaxFiles: 100, scanDefaultSavePath: true, scanCategoryPaths: true, deleteAbandonedDirs: false }
}

function renderStatus(status: ReactNode, seed: (client: QueryClient) => void = () => {}) {
  const client = new QueryClient()
  seed(client)
  render(<QueryClientProvider client={client}>{status}</QueryClientProvider>)
}

describe("ReannounceNavStatus", () => {
  it("counts the active instances where reannounce is on, with no request", () => {
    renderStatus(<ReannounceNavStatus />)

    expect(screen.getByText("tabs.instancesOn:2")).not.toBeNull()
  })
})

describe("OrphanScanNavStatus", () => {
  it("loads the scan settings and the latest runs of the active instances it can read on a page that has none yet", async () => {
    mocks.getSettings.mockImplementation((instanceId: number) => Promise.resolve(settings(instanceId, instanceId === 1)))
    mocks.listRuns.mockResolvedValue([run("completed")])
    renderStatus(<OrphanScanNavStatus />)

    expect(screen.queryByText(/tabs\./)).toBeNull()
    expect(await screen.findByText("tabs.instancesOn:1")).not.toBeNull()
    expect(mocks.getSettings.mock.calls.map(([instanceId]) => instanceId).sort()).toEqual([1, 2])
    expect(mocks.listRuns.mock.calls.map(([instanceId]) => instanceId).sort()).toEqual([1, 2])
  })

  it("counts the instances where the scan is on from the loaded settings", () => {
    renderStatus(<OrphanScanNavStatus />, (client) => {
      client.setQueryData(["orphan-scan", 1, "settings"], settings(1, true))
      client.setQueryData(["orphan-scan", 2, "settings"], settings(2, false))
      client.setQueryData(["orphan-scan", 1, "runs", 5], [run("completed")])
    })

    expect(screen.getByText("tabs.instancesOn:1")).not.toBeNull()
    expect(mocks.getSettings).not.toHaveBeenCalled()
  })

  it("says a scan runs while a loaded run is in progress", () => {
    mocks.listRuns.mockReturnValue(new Promise(() => {}))
    mocks.getSettings.mockReturnValue(new Promise(() => {}))
    renderStatus(<OrphanScanNavStatus />, (client) => {
      client.setQueryData(["orphan-scan", 1, "settings"], settings(1, true))
      client.setQueryData(["orphan-scan", 2, "runs", 5], [run("scanning")])
    })

    expect(screen.getByText("tabs.scanRunning")).not.toBeNull()
  })

  it("says a scan runs once it starts from a card that shows older scans", async () => {
    mocks.trigger.mockResolvedValue({ runId: 2 })
    renderStatus(<><OrphanScanNavStatus /><OlderScansCard /></>, (client) => {
      client.setQueryData(["orphan-scan", 1, "settings"], settings(1, true))
      client.setQueryData(["orphan-scan", 2, "settings"], settings(2, false))
      client.setQueryData(["orphan-scan", 1, "runs", 5], [run("completed")])
      client.setQueryData(["orphan-scan", 1, "runs", 25], [run("completed")])
    })
    expect(screen.getByText("tabs.instancesOn:1")).not.toBeNull()

    mocks.listRuns.mockResolvedValue([run("scanning")])
    fireEvent.click(screen.getByRole("button", { name: "Scan now" }))

    expect(await screen.findByText("tabs.scanRunning")).not.toBeNull()
  })

  it("says a scan runs when the page opens while a scan already runs", async () => {
    mocks.getSettings.mockImplementation((instanceId: number) => Promise.resolve(settings(instanceId, true)))
    mocks.listRuns.mockImplementation((instanceId: number) => Promise.resolve(instanceId === 2 ? [run("scanning")] : [run("completed")]))
    renderStatus(<OrphanScanNavStatus />)

    expect(await screen.findByText("tabs.scanRunning")).not.toBeNull()
  })
})
