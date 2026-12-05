/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { Instance, OrphanScanRun, OrphanScanSettings } from "@/types"

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, opts?: Record<string, unknown>) => opts ? `${key}(${Object.values(opts).join(",")})` : key,
    }),
  }
})

vi.mock("@/components/instances/preferences/OrphanScanPreviewDialog", () => ({
  OrphanScanPreviewDialog: () => null,
}))

vi.mock("@/components/instances/preferences/SettingsSummary", () => ({
  SettingsSummary: ({ parts }: { parts: string[] }) => <span data-testid="settings-summary">{JSON.stringify(parts)}</span>,
}))

const { instancesQuery, settingsQuery, runsQuery, mutation, useOrphanScanRuns } = vi.hoisted(() => {
  const instance = {
    id: 1,
    name: "seedbox-europe-west-archive-01",
    isActive: true,
    hasLocalFilesystemAccess: true,
    filesystemMode: "local",
    capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true },
  }
  const settings = {
    instanceId: 1,
    enabled: true,
    gracePeriodMinutes: 10,
    ignorePaths: [],
    scanIntervalHours: 24,
    previewSort: "size_desc",
    maxFilesPerRun: 1000,
    autoCleanupEnabled: false,
    autoCleanupMaxFiles: 100,
    scanDefaultSavePath: true,
    scanCategoryPaths: true,
    deleteAbandonedDirs: false,
  }
  const run = {
    id: 1,
    instanceId: 1,
    status: "preview_ready",
    triggeredBy: "manual",
    scanPaths: [],
    filesFound: 3,
    filesDeleted: 0,
    foldersDeleted: 0,
    bytesReclaimed: 1024,
    truncated: false,
    startedAt: "2026-01-01T00:00:00Z",
  }
  return {
    instancesQuery: { instances: [instance as unknown as Instance] },
    settingsQuery: { data: settings as unknown as OrphanScanSettings },
    runsQuery: { data: [run as unknown as OrphanScanRun], isLoading: false },
    mutation: { isPending: false, mutate: vi.fn() },
    useOrphanScanRuns: vi.fn<(instanceId: number, options: { limit: number }) => { data: OrphanScanRun[] | undefined; isLoading: boolean; isPlaceholderData: boolean; isError?: boolean; refetch?: () => void }>(
      () => ({ data: [run as unknown as OrphanScanRun], isLoading: false, isPlaceholderData: false })
    ),
  }
})

vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => instancesQuery,
}))

vi.mock("@/hooks/useOrphanScan", () => ({
  ORPHAN_SCAN_RUNS_PAGE_SIZE: 5,
  useToggleOrphanScan: () => mutation,
  useDiscardOrphanScanResults: () => mutation,
  usePrefetchOrphanScanPreview: () => () => {},
  useOrphanScanSettings: () => settingsQuery,
  useOrphanScanRuns,
  useOrphanScanRunPaths: () => ({ data: undefined, isError: false }),
  useTriggerOrphanScan: () => mutation,
  useUpdateOrphanScanSettings: () => mutation,
  useCancelOrphanScanRun: () => mutation,
}))

import { OrphanScanOverview } from "@/components/instances/preferences/OrphanScanOverview"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderExpanded() {
  return render(
    <TooltipProvider>
      <OrphanScanOverview expandedInstances={["1"]} onExpandedInstancesChange={() => {}} />
    </TooltipProvider>
  )
}

describe("OrphanScanOverview instance card", () => {
  it("builds the settings summary from one key per pair", () => {
    const { getByTestId } = renderExpanded()

    expect(JSON.parse(getByTestId("settings-summary").textContent!)).toEqual([
      "preferences.orphanScanOverview.summaryGrace(10)",
      "preferences.orphanScanOverview.summaryInterval(24)",
      "preferences.orphanScanOverview.summaryMax(1,000)",
    ])
  })

  it("asks for at most the 100 runs that the server lists, and offers no older scans past them", () => {
    useOrphanScanRuns.mockImplementation((_instanceId, { limit }) => ({
      data: Array.from({ length: limit <= 100 ? limit : 10 }, (_, index) => ({ ...runsQuery.data[0], id: index + 1 })),
      isLoading: false,
      isPlaceholderData: false,
    }))
    renderExpanded()

    while (screen.queryByText("preferences.orphanScanOverview.showOlderScans")) {
      fireEvent.click(screen.getByText("preferences.orphanScanOverview.showOlderScans"))
    }

    expect(Math.max(...useOrphanScanRuns.mock.calls.map(([, options]) => options.limit))).toBe(100)
  })

  it("says that older scans failed to load instead of saying that no scan ran, and loads them again on Retry", () => {
    const refetch = vi.fn()
    useOrphanScanRuns.mockImplementation((_instanceId, { limit }) => limit === 5
      ? { data: Array.from({ length: 5 }, (_, index) => ({ ...runsQuery.data[0], id: index + 1 })), isLoading: false, isPlaceholderData: false }
      : { data: undefined, isLoading: false, isPlaceholderData: false, isError: true, refetch })
    renderExpanded()

    fireEvent.click(screen.getByText("preferences.orphanScanOverview.showOlderScans"))

    expect(screen.queryByText("preferences.orphanScanOverview.noScansYet")).toBeNull()
    expect(screen.getByText("preferences.orphanScanOverview.runsLoadFailed")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "preferences.orphanScanSettings.retry" }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })
})
