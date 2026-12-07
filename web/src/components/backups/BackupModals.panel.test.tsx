/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { server } from "@/test/msw/server"
import { stubPhone } from "@/test/stubPhone"

const stubs = vi.hoisted(() => ({
  translation: { t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } },
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => stubs.translation,
}))
vi.mock("@/contexts/SyncStreamContext", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/contexts/SyncStreamContext")>(),
  useActivityStream: () => {},
}))
vi.mock("@/hooks/usePersistedInstanceSelection", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/usePersistedInstanceSelection")>(),
  usePersistedInstanceSelection: () => {
    const [id, setId] = useState<number | undefined>(1)
    return [id, setId] as const
  },
}))

import { InstanceBackups } from "@/pages/InstanceBackups"
import { RestoreConfirmDialog } from "./RestoreConfirmDialog"

const VALID_HASH = "0123456789abcdef0123456789abcdef01234567"

const backupSettings = {
  instanceId: 1,
  enabled: true,
  hourlyEnabled: false,
  dailyEnabled: true,
  weeklyEnabled: false,
  monthlyEnabled: false,
  keepHourly: 0,
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 12,
  includeCategories: true,
  includeTags: true,
  includeSavePaths: true,
}

const sampleRun = {
  id: 10,
  instanceId: 1,
  kind: "manual",
  status: "success",
  requestedBy: "ui",
  requestedAt: "2026-11-27T00:00:00Z",
  completedAt: "2026-11-27T00:01:00Z",
  totalBytes: 3072,
  torrentCount: 1,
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

function serveBackups() {
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox", host: "http://seedbox.example.invalid:8080", connected: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
    http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(backupSettings)),
    http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({ runs: [sampleRun], hasMore: false, total: 1 })),
    http.get("*/api/instances/:id/backups/runs/:runId/manifest", () => HttpResponse.json({
      instanceId: 1,
      backupId: 10,
      generatedAt: "2026-11-27T00:01:00Z",
      torrentCount: 1,
      categories: { linux: { savePath: "/data/linux" } },
      tags: ["iso"],
      items: [{ hash: VALID_HASH, name: "Ubuntu 26.04 ISO", category: "linux", tags: ["iso"], sizeBytes: 1024, torrentBlob: "blob" }],
    })),
    http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json({
      mode: "incremental",
      runId: 10,
      instanceId: 1,
      categories: {},
      tags: {},
      torrents: { add: [{ manifest: { hash: VALID_HASH, name: "Ubuntu 26.04 ISO", sizeBytes: 1024 } }] },
    }))
  )
}

function renderBackups() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <InstanceBackups />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
}

afterEach(() => {
  vi.clearAllMocks()
})

describe("RestoreConfirmDialog panel shape and valid description HTML", () => {
  const torrents = { added: 2, updated: 1, deleted: 3 }

  it.each([
    ["upright", "drawer"],
    ["tablet", "alert dialog"],
    ["desktop", "alert dialog"],
  ] as const)("on a %s screen, opens as a %s with Cancel focused and no nested paragraphs", async (screenKind, expected) => {
    stubPhone(screenKind)
    render(<RestoreConfirmDialog open onOpenChange={() => {}} mode="complete" torrents={torrents} onConfirm={() => {}} />)

    const dialog = await screen.findByRole("alertdialog")
    expect(panelShape()).toBe(expected)
    expect(dialog.querySelector("p p")).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "backups.history.cancel" })))
  })
})

describe("InstanceBackups modals", () => {
  it.each([
    ["upright", "sheet"],
    ["sideways", "sheet"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, Restore dialog opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    serveBackups()
    renderBackups()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.restoreFromLatest" })
    await waitFor(() => expect(restoreBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(restoreBtn)

    await screen.findByText("Ubuntu 26.04 ISO")
    expect(panelShape()).toBe(expected)
  })

  it("keeps restore toggle state across 640 px resize", async () => {
    const resize = stubPhone("upright")
    serveBackups()
    renderBackups()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.restoreFromLatest" })
    await waitFor(() => expect(restoreBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(restoreBtn)
    await screen.findByText("Ubuntu 26.04 ISO")

    fireEvent.click(screen.getByRole("switch", { name: "backups.restore.dryRun" }))
    expect(screen.getByRole("switch", { name: "backups.restore.dryRun" }).getAttribute("aria-checked")).toBe("false")

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByRole("switch", { name: "backups.restore.dryRun" }).getAttribute("aria-checked")).toBe("false")
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, View Manifest opens as a %s with a close button and no touch text focus", async (screenKind, expected) => {
    stubPhone(screenKind)
    serveBackups()
    renderBackups()

    fireEvent.click(await screen.findByRole("button", { name: "backups.history.actions.viewManifest" }))
    await screen.findByText("Ubuntu 26.04 ISO")
    expect(panelShape()).toBe(expected)
    expect(screen.getByRole("button", { name: "actions.close" })).toBeTruthy()
    if (screenKind !== "desktop") {
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(focusedTextField()).toBeNull()
    }
  })

  it("keeps Manifest search text across 640 px resize", async () => {
    const resize = stubPhone("upright")
    serveBackups()
    renderBackups()

    fireEvent.click(await screen.findByRole("button", { name: "backups.history.actions.viewManifest" }))
    await screen.findByText("Ubuntu 26.04 ISO")
    fireEvent.change(screen.getByLabelText("backups.manifest.searchAria"), { target: { value: "Ubuntu" } })

    act(() => resize("tablet"))
    expect(panelShape()).toBe("dialog")
    expect(screen.getByLabelText<HTMLInputElement>("backups.manifest.searchAria").value).toBe("Ubuntu")
  })

  it.each([
    ["upright", "drawer"],
    ["tablet", "dialog"],
    ["desktop", "dialog"],
  ] as const)("on a %s screen, Import Backup dialog opens as a %s", async (screenKind, expected) => {
    stubPhone(screenKind)
    serveBackups()
    renderBackups()

    fireEvent.click(await screen.findByRole("button", { name: "backups.import.title" }))
    await screen.findByRole("dialog")
    expect(panelShape()).toBe(expected)
  })

  it("locks Delete All Backups confirmation while pending and stays open on failure", async () => {
    stubPhone("desktop")
    serveBackups()
    let failDelete: () => void = () => {}
    server.use(
      http.delete("*/api/instances/:id/backups/runs", () => new Promise<Response>(resolve => {
        failDelete = () => resolve(HttpResponse.json({ error: "delete failed" }, { status: 500 }))
      }))
    )
    renderBackups()

    const deleteAllBtn = await screen.findByRole("button", { name: "backups.history.deleteAll" })
    await waitFor(() => expect(deleteAllBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(deleteAllBtn)

    const dialog = await screen.findByRole("alertdialog")
    expect(panelShape()).toBe("alert dialog")
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "backups.history.deleteAllConfirm" })
    fireEvent.click(confirm)

    await waitFor(() => expect(confirm.disabled).toBe(true))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.queryByRole("alertdialog")).not.toBeNull()

    failDelete()
    await waitFor(() => expect(confirm.disabled).toBe(false))
    expect(screen.queryByRole("alertdialog")).not.toBeNull()
  })
})
