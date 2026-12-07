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
import type { Instance, OrphanScanRun, OrphanScanSettings } from "@/types"

const mocks = vi.hoisted(() => ({
  api: {
    testSSH: vi.fn(),
    replaceSSHHostKey: vi.fn(),
  },
  orphanScanSettings: {
    isLoading: false,
    isError: false,
    data: {
      id: 1,
      instanceId: 1,
      enabled: true,
      gracePeriodMinutes: 30,
      scanIntervalHours: 6,
      previewSort: "size_desc",
      maxFilesPerRun: 100,
      ignorePaths: [],
      autoCleanupEnabled: false,
      autoCleanupMaxFiles: 100,
      scanDefaultSavePath: false,
      scanCategoryPaths: false,
      deleteAbandonedDirs: false,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    } as OrphanScanSettings,
    refetch: vi.fn(),
  },
  orphanScanUpdate: { isPending: false, mutate: vi.fn() },
  orphanScanRun: {
    data: {
      id: 1,
      instanceId: 1,
      status: "preview_ready",
      triggeredBy: "manual",
      scanPaths: [],
      filesFound: 1,
      filesDeleted: 0,
      foldersDeleted: 0,
      bytesReclaimed: 1024,
      truncated: false,
      partial: false,
      errorMessage: "",
      filesystemMode: "local",
      identityComplete: true,
      startedAt: "2026-01-01T00:00:00Z",
      files: [{ id: 1, runId: 1, filePath: "/data/orphan.mkv", fileSize: 1024, isAbandonedDir: false, status: "pending" }],
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  orphanScanConfirm: { isPending: false, mutate: vi.fn() },
  reannounceSaving: { count: 0 },
  emptyChecking: new Set<number>(),
  dateFormatters: { formatISOTimestamp: (iso: string) => iso },
  instances: {
    instances: [{
      id: 1,
      name: "seedbox",
      host: "http://seedbox.example.invalid:8080",
      username: "",
      tlsSkipVerify: false,
      hasLocalFilesystemAccess: true,
      capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true },
      filesystemMode: "local",
      useHardlinks: false,
      hardlinkBaseDir: "",
      hardlinkDirPreset: "flat",
      useReflinks: false,
      fallbackToRegularMode: false,
      sortOrder: 0,
      isActive: true,
      sshHost: "box.example.invalid",
      sshPort: 22,
      sshUsername: "qui",
      sshHostKeyPinned: false,
      sshTier: "sftp",
      reannounceSettings: {
        enabled: false,
        initialWaitSeconds: 15,
        reannounceIntervalSeconds: 7,
        maxAgeSeconds: 600,
        maxRetries: 50,
        aggressive: false,
        monitorAll: true,
        excludeCategories: false,
        categories: [],
        excludeTags: false,
        tags: [],
        excludeTrackers: false,
        trackers: [],
      },
    } as Instance],
    deleteInstance: () => {},
    setInstanceStatus: () => {},
    isDeleting: false,
    isUpdatingStatus: false,
    updatingStatusId: undefined,
    updateInstance: () => {},
    isUpdating: false,
  },
  translation: { t: (key: string) => key },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/hooks/useInstances", () => ({
  useInstances: () => mocks.instances,
  useInstancesChecking: () => mocks.emptyChecking,
}))
vi.mock("@/lib/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  api: mocks.api,
}))
vi.mock("@/components/ui/copy-button", () => ({ CopyButton: () => null }))
vi.mock("@/hooks/useDateTimeFormatters", () => ({
  useDateTimeFormatters: () => mocks.dateFormatters,
}))
vi.mock("@/hooks/useOrphanScan", () => ({
  ORPHAN_SCAN_PREVIEW_PAGE_SIZE: 200,
  useOrphanScanSettings: () => mocks.orphanScanSettings,
  useUpdateOrphanScanSettings: () => mocks.orphanScanUpdate,
  useOrphanScanRun: () => mocks.orphanScanRun,
  useConfirmOrphanScanDeletion: () => mocks.orphanScanConfirm,
}))
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-query")>(),
  useIsMutating: () => mocks.reannounceSaving.count,
}))
vi.mock("./InstanceSettingsPanel", () => ({ InstanceSettingsPanel: () => <input aria-label="Host" /> }))
vi.mock("./TrackerReannounceForm", () => ({ TrackerReannounceForm: ({ formId }: { formId?: string }) => <form id={formId}><input aria-label="Wait" /></form> }))

import { InstancePreferencesDialog } from "./InstancePreferencesDialog"
import { InstanceSSHPanel } from "./InstanceSSHPanel"
import { OrphanScanPreviewDialog } from "./OrphanScanPreviewDialog"
import { OrphanScanSettingsDialog } from "./OrphanScanSettingsDialog"
import { OrphanScanStopDialog } from "./OrphanScanStopDialog"
import { ReannounceEnableWarningDialog } from "./ReannounceEnableWarning"
import { ReannounceSettingsDialog } from "./ReannounceSettingsDialog"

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
  mocks.orphanScanUpdate.isPending = false
  mocks.orphanScanConfirm.isPending = false
  mocks.reannounceSaving.count = 0
  vi.clearAllMocks()
})

describe("InstancePreferencesDialog panel shape and touch focus", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <InstancePreferencesDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" instance={mocks.instances.instances[0]} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(
      <InstancePreferencesDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" instance={mocks.instances.instances[0]} />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })
})

describe("InstanceSSHPanel replace host key confirmation", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, asks as a %s with Cancel focused", async (screenKind, expected) => {
    stubPhone(screenKind)
    mocks.api.testSSH.mockResolvedValue({
      status: "mismatch",
      hostKey: "BBBB",
      fingerprint: "SHA256:new",
      pinnedFingerprint: "SHA256:old",
    })
    render(<InstanceSSHPanel instance={mocks.instances.instances[0]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByText("preferences.ssh.buttons.test"))
    fireEvent.click(await screen.findByText("preferences.ssh.buttons.replace"))

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "preferences.ssh.replaceDialog.cancel" })))
  })

  it("closes at once when confirmed while host key replacement runs", async () => {
    stubPhone("desktop")
    mocks.api.testSSH.mockResolvedValue({
      status: "mismatch",
      hostKey: "BBBB",
      fingerprint: "SHA256:new",
      pinnedFingerprint: "SHA256:old",
    })
    mocks.api.replaceSSHHostKey.mockReturnValue(new Promise(() => {}))
    render(<InstanceSSHPanel instance={mocks.instances.instances[0]} />, { wrapper: wrapper() })

    fireEvent.click(screen.getByText("preferences.ssh.buttons.test"))
    fireEvent.click(await screen.findByText("preferences.ssh.buttons.replace"))
    fireEvent.click(await screen.findByRole("button", { name: "preferences.ssh.replaceDialog.confirm" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(mocks.api.replaceSSHHostKey).toHaveBeenCalledWith(1, "BBBB")
  })
})

describe("OrphanScanSettingsDialog panel shape, touch focus, and save lock", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<OrphanScanSettingsDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<OrphanScanSettingsDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("stays open on Escape while settings save", async () => {
    stubPhone("desktop")
    mocks.orphanScanUpdate.isPending = true
    const onOpenChange = vi.fn()
    render(<OrphanScanSettingsDialog open onOpenChange={onOpenChange} instanceId={1} instanceName="seedbox" />, { wrapper: wrapper() })

    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe("OrphanScanPreviewDialog panel shape and deletion lock", () => {
  const run = mocks.orphanScanRun.data as unknown as OrphanScanRun

  it.each([
    ["upright", "drawer"],
    ["sideways", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s without a redundant header close button", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<OrphanScanPreviewDialog open onOpenChange={() => {}} instanceId={1} run={run} />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
    expect(screen.queryByRole("button", { name: "actions.close" })).toBeNull()
  })

  it("stays open on Escape while deletion starts", async () => {
    stubPhone("desktop")
    mocks.orphanScanConfirm.isPending = true
    const onOpenChange = vi.fn()
    render(<OrphanScanPreviewDialog open onOpenChange={onOpenChange} instanceId={1} run={run} />, { wrapper: wrapper() })

    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe("OrphanScanStopDialog confirmation shape", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, asks as a %s with Keep focused", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(
      <OrphanScanStopDialog
        stop={{ kind: "discard", runId: 1, count: 3 }}
        onOpenChange={() => {}}
        onConfirm={() => {}}
      />,
      { wrapper: wrapper() }
    )

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "preferences.orphanScanOverview.discardConfirm.keep" })))
  })
})

describe("ReannounceSettingsDialog panel shape, touch focus, and save lock", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<ReannounceSettingsDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it.each(["upright", "tablet"] as const)("focuses no text field on open on a %s touch screen", async (screenKind) => {
    stubPhone(screenKind)
    render(<ReannounceSettingsDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" />, { wrapper: wrapper() })

    await screen.findByRole("dialog")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(focusedTextField()).toBeNull()
  })

  it("stays open on Escape while settings save", async () => {
    stubPhone("desktop")
    mocks.reannounceSaving.count = 1
    const onOpenChange = vi.fn()
    render(<ReannounceSettingsDialog open onOpenChange={onOpenChange} instanceId={1} instanceName="seedbox" />, { wrapper: wrapper() })

    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

describe("ReannounceEnableWarningDialog confirmation shape and pending lock", () => {
  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, asks as a %s with Cancel focused", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<ReannounceEnableWarningDialog open onOpenChange={() => {}} onConfirm={() => {}} />, { wrapper: wrapper() })

    await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "card.deleteDialog.cancel" })))
  })

  it("stays open on Escape while an async confirmation runs and stays open if it fails", async () => {
    stubPhone("desktop")
    let fail: (error: Error) => void = () => {}
    const onOpenChange = vi.fn()
    render(
      <ReannounceEnableWarningDialog
        open
        onOpenChange={onOpenChange}
        onConfirm={() => new Promise<void>((_resolve, reject) => {
          fail = reject
        })}
      />,
      { wrapper: wrapper() }
    )

    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "preferences.reannounceWarning.enable" })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()

    fail(new Error("save failed"))
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })
})
