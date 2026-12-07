/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { stubPhone } from "@/test/stubPhone"
import type { DirScanDirectory, DirScanSettings, InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => {
  const settings: DirScanSettings = {
    id: 1,
    enabled: true,
    matchMode: "strict",
    sizeTolerancePercent: 2,
    minPieceRatio: 98,
    maxSearcheesPerRun: 0,
    maxSearcheeAgeDays: 0,
    allowPartial: false,
    skipPieceBoundarySafetyCheck: false,
    startPaused: false,
    downloadMissingFiles: false,
    category: "",
    tags: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  }
  const directory: DirScanDirectory = {
    id: 1,
    path: "/data/media",
    tags: [],
    allowedDownloadClients: [],
    enabled: true,
    targetInstanceId: 1,
    scanIntervalMinutes: 1440,
    skipIndividualEpisodes: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  }
  return {
    settings: { data: settings, isLoading: false, isLoadingError: false },
    directories: { data: [directory], isLoading: false, isLoadingError: false },
    runs: { data: [], isLoading: false },
    query: { data: undefined as unknown, isLoading: false, isError: false },
    createDir: { mutate: vi.fn(), isPending: false },
    updateDir: { mutate: vi.fn(), isPending: false },
    resetFiles: { mutateAsync: vi.fn(), isPending: false },
    mutation: { mutate: vi.fn(), mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false },
    translation: { t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } },
  }
})

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => ({
    formatISOTimestamp: (value: string) => value,
    formatDate: (value: Date) => value.toISOString(),
  }),
}))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => mocks.query }))
vi.mock("@/lib/api", () => ({ api: {} }))
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-query")>(),
  useQueries: () => [],
}))
vi.mock("@/hooks/useDirScan", async (importOriginal) => ({
  isRunActive: (await importOriginal<typeof import("@/hooks/useDirScan")>()).isRunActive,
  useCancelDirScan: () => mocks.mutation,
  useCreateDirScanDirectory: () => mocks.createDir,
  useDeleteDirScanDirectory: () => mocks.mutation,
  useDirScanDirectories: () => mocks.directories,
  useDirScanRunInjections: () => mocks.query,
  useDirScanRuns: () => mocks.runs,
  useDirScanSettings: () => mocks.settings,
  useDirScanStatus: () => mocks.query,
  useRequeueDirScanNoMatch: () => mocks.mutation,
  useResetDirScanFiles: () => mocks.resetFiles,
  useTriggerDirScan: () => mocks.mutation,
  useUpdateDirScanDirectory: () => mocks.updateDir,
  useUpdateDirScanSettings: () => mocks.mutation,
}))

import { DirScanTab } from "../DirScanTab"

const local = {
  id: 1,
  name: "local",
  hasLocalFilesystemAccess: true,
  useHardlinks: true,
  useReflinks: false,
  capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true },
} as unknown as InstanceResponse

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>{children}</TooltipProvider>
      </QueryClientProvider>
    )
  }
}

afterEach(() => {
  mocks.createDir.isPending = false
  mocks.updateDir.isPending = false
  mocks.resetFiles.isPending = false
  vi.clearAllMocks()
})

describe("DirScanTab modals", () => {
  it("keeps focus on the SettingsDialog container on desktop so FieldHelp does not open on launch", async () => {
    stubPhone("desktop")
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.scannerSettings/ }))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() => expect(document.activeElement).toBe(dialog))
  })

  it("locks DirectoryDialog on Escape while saving", async () => {
    stubPhone("desktop")
    mocks.createDir.isPending = true
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.addDirectory/ }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.queryByRole("dialog")).not.toBeNull()
  })

  it("locks Reset scan progress confirm while pending and stays open on failure", async () => {
    stubPhone("desktop")
    let rejectReset: (error: Error) => void = () => {}
    mocks.resetFiles.mutateAsync.mockImplementation(() => new Promise<void>((_resolve, reject) => {
      rejectReset = reject
    }))
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByText("dirScan.interval"))
    fireEvent.click(await screen.findByRole("button", { name: /dirScan\.resetScanProgress/ }))
    const dialog = await screen.findByRole("alertdialog")
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "dirScan.resetFilesButton" })

    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.queryByRole("alertdialog")).not.toBeNull()

    rejectReset(new Error("reset failed"))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(screen.queryByRole("alertdialog")).not.toBeNull()
  })
})
