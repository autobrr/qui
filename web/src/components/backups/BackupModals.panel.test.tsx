/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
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

describe("InstanceBackups delete-all confirm", () => {
  it("locks Delete All Backups confirmation while pending and stays open on failure", async () => {
    stubPhone("desktop")
    let failDelete: () => void = () => {}
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox", host: "http://seedbox.example.invalid:8080", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(backupSettings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({ runs: [sampleRun], hasMore: false, total: 1 })),
      http.delete("*/api/instances/:id/backups/runs", () => new Promise<Response>(resolve => {
        failDelete = () => resolve(HttpResponse.json({ error: "delete failed" }, { status: 500 }))
      }))
    )
    renderBackups()

    const deleteAllBtn = await screen.findByRole("button", { name: "backups.history.deleteAll" })
    await waitFor(() => expect(deleteAllBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(deleteAllBtn)

    const dialog = await screen.findByRole("alertdialog")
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
