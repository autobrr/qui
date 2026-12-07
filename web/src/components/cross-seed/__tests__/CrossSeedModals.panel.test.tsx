/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
import { RouteProtectionConfirmDialog } from "../RouteProtectionConfirm"
import { CancelRunDialog } from "../RunFooter"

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

function panelShape() {
  if (document.querySelector("[data-vaul-drawer]")) return "drawer"
  if (document.querySelector("[data-slot=\"sheet-content\"]")) return "sheet"
  if (document.querySelector("[data-slot=\"alert-dialog-content\"]")) return "alert dialog"
  if (document.querySelector("[data-slot=\"dialog-content\"]")) return "dialog"
  return "none"
}

function focusedTextField() {
  const active = document.activeElement
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null
}

afterEach(() => {
  mocks.createDir.isPending = false
  mocks.updateDir.isPending = false
  mocks.resetFiles.isPending = false
  vi.clearAllMocks()
})

describe("DirScanTab modals", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, SettingsDialog opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.scannerSettings/ }))
    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it("keeps focus on the SettingsDialog container on desktop so FieldHelp does not open on launch", async () => {
    stubPhone("desktop")
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.scannerSettings/ }))
    const dialog = await screen.findByRole("dialog")
    await waitFor(() => expect(document.activeElement).toBe(dialog))
  })

  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, DirectoryDialog opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.addDirectory/ }))
    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open in DirectoryDialog on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.addDirectory/ }))
    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("keeps typed path in DirectoryDialog across 640 px", async () => {
    const resize = stubPhone("upright")
    render(<DirScanTab instances={[local]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByRole("button", { name: /dirScan\.addDirectory/ }))
    fireEvent.change(await screen.findByLabelText("dirScan.directoryDialog.pathLabel"), { target: { value: "/mnt/archive" } })

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByLabelText<HTMLInputElement>("dirScan.directoryDialog.pathLabel").value).toBe("/mnt/archive")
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

describe("RouteProtectionConfirmDialog panel shape, valid description HTML, and pending lock", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, opens as a %s with Cancel focused and no nested paragraphs", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <RouteProtectionConfirmDialog
        open
        onOpenChange={() => {}}
        onConfirm={() => {}}
        sourceName="library-a"
        crossSeedName="seedbox"
        routedTorrents={3}
        confirmLabel="Save route"
      />,
      { wrapper: wrapper() }
    )

    const dialog = await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    expect(dialog.querySelector("p p")).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "routeConfirm.cancel" })))
  })

  it("stays locked while async confirmation runs and stays open if it fails", async () => {
    stubPhone("desktop")
    let fail: (error: Error) => void = () => {}
    const onOpenChange = vi.fn()
    render(
      <RouteProtectionConfirmDialog
        open
        onOpenChange={onOpenChange}
        onConfirm={() => new Promise<void>((_resolve, reject) => { fail = reject })}
        sourceName="library-a"
        crossSeedName="seedbox"
        routedTorrents={3}
        confirmLabel="Save route"
      />,
      { wrapper: wrapper() }
    )

    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Save route" })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()

    fail(new Error("save failed"))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })
})

describe("CancelRunDialog confirmation shape", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, asks as a %s with Keep Running focused", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <CancelRunDialog
        open
        onOpenChange={() => {}}
        onCancel={() => {}}
        title="Cancel run?"
        description="The run stops."
      />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "cancelDialog.keepRunning" })))
  })
})
