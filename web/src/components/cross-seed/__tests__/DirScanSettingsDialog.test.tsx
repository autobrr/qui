/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { DirScanSettings, DirScanSettingsUpdate, InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => {
  const query = { data: undefined as unknown, isLoading: false, isError: false }
  const mutation = { mutate: () => {}, mutateAsync: () => Promise.resolve(), isPending: false }
  const saves: { answer: (settings: DirScanSettings) => void, fail: (error: Error) => void }[] = []
  return { query, mutation, directories: { data: [] as unknown[], isLoading: false }, saves }
})

const stored: DirScanSettings = {
  id: 1, enabled: true, matchMode: "strict", sizeTolerancePercent: 5, minPieceRatio: 98, maxSearcheesPerRun: 0, maxSearcheeAgeDays: 0,
  allowPartial: false, skipPieceBoundarySafetyCheck: false, startPaused: false, downloadMissingFiles: false, category: "", tags: [],
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
}

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/components/ui/field-help", () => ({
  FieldHelp: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({ formatISOTimestamp: (value: string) => value, formatDate: (value: Date) => value.toISOString() }),
}))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => mocks.query }))
vi.mock("@/lib/api", () => ({
  api: {
    getDirScanSettings: () => Promise.resolve(stored),
    updateDirScanSettings: (data: DirScanSettingsUpdate) => new Promise<DirScanSettings>((resolve, reject) => {
      mocks.saves.push({ answer: (settings) => resolve({ ...settings, ...data }), fail: reject })
    }),
  },
}))
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-query")>(),
  useQueries: () => [],
}))
vi.mock("@/hooks/useDirScan", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/useDirScan")>()
  return {
    isRunActive: real.isRunActive,
    useDirScanSettings: real.useDirScanSettings,
    useUpdateDirScanSettings: real.useUpdateDirScanSettings,
    useCancelDirScan: () => mocks.mutation,
    useCreateDirScanDirectory: () => mocks.mutation,
    useDeleteDirScanDirectory: () => mocks.mutation,
    useDirScanDirectories: () => mocks.directories,
    useDirScanRunInjections: () => mocks.query,
    useDirScanRuns: () => mocks.query,
    useDirScanStatus: () => mocks.query,
    useRequeueDirScanNoMatch: () => mocks.mutation,
    useResetDirScanFiles: () => mocks.mutation,
    useTriggerDirScan: () => mocks.mutation,
    useUpdateDirScanDirectory: () => mocks.mutation,
  }
})

import { DirScanTab } from "../DirScanTab"

const local = { id: 1, name: "local", hasLocalFilesystemAccess: true, capabilities: { read: true, identity: true, trustedIdentity: false, write: true, content: false } } satisfies Partial<InstanceResponse>

function switchById(id: string) {
  const element = document.getElementById(id)
  if (!element) throw new Error(`no switch ${id}`)
  return element
}

async function openSettings() {
  fireEvent.click(screen.getByRole("button", { name: /dirScan\.scannerSettings/ }))
  await screen.findByText("dirScan.settingsDialog.title")
}

describe("DirScanTab scanner settings", () => {
  beforeEach(() => {
    mocks.saves.length = 0
  })

  it.each([
    { name: "answers", settle: () => mocks.saves[0].answer({ ...stored, updatedAt: "2026-01-02T00:00:00Z" }) },
    { name: "fails", settle: () => mocks.saves[0].fail(new Error("save failed")) },
  ])("keeps a change typed into the reopened dialog when the earlier save $name", async ({ settle }) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <DirScanTab instances={[local as unknown as InstanceResponse]} />
      </QueryClientProvider>
    )
    await waitFor(() => expect(client.getQueryData(["dir-scan", "settings"])).toEqual(stored))

    await openSettings()
    fireEvent.click(switchById("start-paused"))
    fireEvent.click(screen.getByRole("button", { name: "dirScan.settingsDialog.save" }))
    await waitFor(() => expect(screen.queryByText("dirScan.settingsDialog.title")).toBeNull())
    await waitFor(() => expect(mocks.saves).toHaveLength(1))

    await openSettings()
    expect(switchById("start-paused").getAttribute("aria-checked")).toBe("true")
    fireEvent.click(switchById("allow-partial"))
    expect(switchById("allow-partial").getAttribute("aria-checked")).toBe("true")

    await act(async () => {
      settle()
    })
    await waitFor(() => expect(client.isMutating()).toBe(0))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))

    expect(switchById("allow-partial").getAttribute("aria-checked")).toBe("true")
  })
})
