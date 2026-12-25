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
import type { BackupLifetimeCounters } from "@/types"

const stubs = vi.hoisted(() => ({
  translation: { t: (key: string, values?: { size?: string }) => values?.size ? `${key} ${values.size}` : key, i18n: { language: "en", resolvedLanguage: "en" } },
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

type ManifestItem = { hash: string; name: string; category?: string; tags?: string[]; sizeBytes: number }

function serveBackups(manifestItems: ManifestItem[], torrents: Record<string, unknown>, lifetimeCounters?: BackupLifetimeCounters) {
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
    http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
    http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
    http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
      runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: manifestItems.length }],
      hasMore: false,
    })),
    http.get("*/api/instances/:id/backups/runs/:runId/manifest", () => HttpResponse.json({
      instanceId: 1,
      generatedAt: "2026-11-27T00:01:00Z",
      torrentCount: manifestItems.length,
      categories: { movies: { name: "movies", savePath: "/movies" } },
      tags: ["hd"],
      items: manifestItems,
      lifetimeCounters,
    })),
    http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json({
      mode: "incremental",
      runId: 10,
      instanceId: 1,
      categories: {},
      tags: {},
      torrents,
      lifetimeCounters,
    }))
  )
}

function archiveItems(count: number): ManifestItem[] {
  return Array.from({ length: count }, (_, i) => ({
    hash: `b${i.toString(16).padStart(39, "0")}`,
    name: `Archive Release ${i}`,
    category: i % 2 === 0 ? "movies" : "tv",
    tags: [i === count - 1 ? "unique-tag" : "hd"],
    sizeBytes: 1024 * (i + 1),
  }))
}

function plannedAdds(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    manifest: {
      hash: `c${i.toString(16).padStart(39, "0")}`,
      name: `Planned Torrent ${i}`,
      category: "movies",
      sizeBytes: 2048,
    },
  }))
}

describe("InstanceBackups virtualization", () => {
  it("virtualizes large manifests and keeps collapsed restore groups unmounted until expanded", async () => {
    serveBackups(archiveItems(200), { add: plannedAdds(120) })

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

  it("finds a manifest item by a search that spans its name and its category", async () => {
    serveBackups(archiveItems(20), { add: plannedAdds(1) })
    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "backups.history.actions.viewManifest" }))
    await waitFor(() => expect(screen.getByRole("dialog").querySelectorAll("tbody tr").length).toBeGreaterThan(0))
    fireEvent.change(screen.getByRole("textbox", { name: "backups.manifest.searchAria" }), {
      target: { value: "release 7 tv" },
    })

    expect(await screen.findByText("Archive Release 7")).toBeTruthy()
    expect(screen.queryByText("Archive Release 8")).toBeNull()
  })

  it("gives a long restore list the scroll height of all its rows and the space between them", async () => {
    const rowHeight = 40
    const rowGap = 4
    const count = 120
    serveBackups(archiveItems(1), { add: plannedAdds(count) })
    renderPage()

    await screen.findByRole("button", { name: "backups.history.actions.viewManifest" })
    fireEvent.click(screen.getByRole("button", { name: "backups.history.restoreFromLatest" }))
    await screen.findByText("backups.restore.add")
    fireEvent.click(screen.getByRole("button", { name: /backups\.restore\.add/ }))
    const restoreDialog = screen.getByRole("dialog")
    await waitFor(() => expect(restoreDialog.querySelectorAll("li").length).toBeGreaterThan(0))

    const list = restoreDialog.querySelector("ul")
    if (!list) throw new Error("no restore list")
    const rendered = list.querySelectorAll("li").length
    const spacers = Number.parseFloat(list.style.paddingTop || "0") + Number.parseFloat(list.style.paddingBottom || "0")
    expect(spacers + rendered * rowHeight + (rendered - 1) * rowGap).toBe(count * rowHeight + (count - 1) * rowGap)
  })
})

describe("InstanceBackups lifetime counters", () => {
  const allTexts = [
    "backups.manifest.lifetimeCounters 742 KiB",
    "backups.manifest.lifetimeCountersUnavailable",
    "backups.restore.lifetimeCountersNotApplied",
    "backups.restore.lifetimeCountersUnavailable",
  ]
  const shownTexts = () => allTexts.filter(text => screen.queryByText(text))

  it.each<[string, BackupLifetimeCounters | undefined, string[], string[]]>([
    ["current", { state: "available", sizeBytes: 742 * 1024 }, [allTexts[0]], [allTexts[2]]],
    ["older", undefined, [], []],
    ["damaged", { state: "unavailable", sizeBytes: 0 }, [allTexts[1]], [allTexts[3]]],
  ])("tells what a %s backup holds and keeps the restore available", async (_, counters, inManifest, inPreview) => {
    serveBackups(archiveItems(1), { add: plannedAdds(1) }, counters)
    renderPage()

    fireEvent.click(await screen.findByRole("button", { name: "backups.history.actions.viewManifest" }))
    await screen.findByText("Archive Release 0")
    expect(shownTexts()).toEqual(inManifest)
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    fireEvent.click(screen.getByRole("button", { name: "backups.history.restoreFromLatest" }))
    await screen.findByText("Planned Torrent 0")
    expect(shownTexts()).toEqual(inPreview)
    expect(screen.getByRole("button", { name: "backups.restore.runDryRun" }).hasAttribute("disabled")).toBe(false)

    fireEvent.click(screen.getByRole("button", { name: "backups.restore.excludeAria" }))
    expect(shownTexts()).toEqual([])
  })
})
