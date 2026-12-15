/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { server } from "@/test/msw/server"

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

import { InstanceBackups } from "./InstanceBackups"

const settings = {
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

function renderPage() {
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
  cleanup()
})

describe("InstanceBackups virtualization", () => {
  it("virtualizes large manifests and keeps collapsed restore groups unmounted until expanded", async () => {
    const manifestItems = Array.from({ length: 200 }, (_, i) => ({
      hash: `b${i.toString(16).padStart(39, "0")}`,
      name: `Archive Release ${i}`,
      category: i % 2 === 0 ? "movies" : "tv",
      tags: [i === 199 ? "unique-tag" : "hd"],
      sizeBytes: 1024 * (i + 1),
    }))
    const planAdd = Array.from({ length: 120 }, (_, i) => ({
      manifest: {
        hash: `c${i.toString(16).padStart(39, "0")}`,
        name: `Planned Torrent ${i}`,
        category: "movies",
        sizeBytes: 2048,
      },
    }))

    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: 200 }],
        hasMore: false,
      })),
      http.get("*/api/instances/:id/backups/runs/:runId/manifest", () => HttpResponse.json({
        instanceId: 1,
        generatedAt: "2026-11-27T00:01:00Z",
        torrentCount: manifestItems.length,
        categories: { movies: { name: "movies", savePath: "/movies" } },
        tags: ["hd"],
        items: manifestItems,
      })),
      http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json({
        mode: "incremental",
        runId: 10,
        instanceId: 1,
        categories: {},
        tags: {},
        torrents: { add: planAdd },
      }))
    )

    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "backups.history.actions.viewManifest" }))
    await waitFor(() => expect(screen.getByRole("dialog").querySelectorAll("tbody tr").length).toBeGreaterThan(0))
    const manifestDialog = screen.getByRole("dialog")
    expect(manifestDialog.querySelectorAll("tbody tr").length).toBeLessThan(50)

    fireEvent.change(screen.getByRole("textbox", { name: "backups.manifest.searchAria" }), {
      target: { value: "unique-tag" },
    })
    expect(await screen.findByText("Archive Release 199")).toBeTruthy()

    fireEvent.keyDown(manifestDialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    fireEvent.click(screen.getByRole("button", { name: "backups.history.restoreFromLatest" }))
    await screen.findByText("backups.restore.add")
    const restoreDialog = screen.getByRole("dialog")
    expect(restoreDialog.querySelectorAll("li").length).toBe(0)

    fireEvent.click(screen.getByRole("button", { name: /backups\.restore\.add/ }))
    await waitFor(() => expect(restoreDialog.querySelectorAll("li").length).toBeGreaterThan(0))
    expect(restoreDialog.querySelectorAll("li").length).toBeLessThan(50)

    fireEvent.click(screen.getAllByRole("button", { name: "backups.restore.excludeAria" })[0])
    expect(screen.getAllByRole("button", { name: "backups.restore.includeAria" }).length).toBe(1)
  })
})
