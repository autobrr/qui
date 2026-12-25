/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { useState } from "react"
import { toast } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { server } from "@/test/msw/server"

const stubs = vi.hoisted(() => ({
  translation: { t: (key: string) => key, i18n: { language: "en", resolvedLanguage: "en" } },
  incognito: false,
}))

vi.mock("@/lib/incognito/mode", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/incognito/mode")>(),
  useIncognitoMode: () => [stubs.incognito, () => {}],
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

const settings = {
  instanceId: 1, enabled: true, hourlyEnabled: false, dailyEnabled: true, weeklyEnabled: false, monthlyEnabled: false,
  keepHourly: 0, keepDaily: 7, keepWeekly: 4, keepMonthly: 12, includeCategories: true, includeTags: true, includeSavePaths: true,
}

const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(500))

describe("InstanceBackups restore dialog", () => {
  afterEach(() => {
    vi.useRealTimers()
    stubs.incognito = false
  })

  it("hides the reason of a restore error in incognito mode, because it can name a torrent", async () => {
    stubs.incognito = true
    const hash = "abcdef0123456789abcdef0123456789abcdef01"
    const plan = { mode: "incremental", runId: 10, instanceId: 1, categories: {}, tags: {}, torrents: { add: [{ manifest: { hash, name: "Planted.Movie.2024.1080p.WEB-DL-GRP", sizeBytes: 1024 } }] } }
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: 1 }],
        hasMore: false,
      })),
      http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json(plan)),
      http.post("*/api/instances/:id/backups/runs/:runId/restore", () => HttpResponse.json({
        mode: "incremental", runId: 10, instanceId: 1, dryRun: false, plan, applied: { categories: {}, tags: {}, torrents: {} },
        errors: [{ operation: "add_torrent", target: hash, message: "Already in qBittorrent as \"Planted.Movie.2024.1080p.WEB-DL-GRP\"" }],
      }))
    )
    renderPage()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.restoreFromLatest" })
    await waitFor(() => expect(restoreBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(restoreBtn)
    fireEvent.click(await screen.findByRole("switch", { name: "backups.restore.dryRun" }))
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.execute" }))
    fireEvent.click(await screen.findByRole("button", { name: "backups.restore.confirm.action" }))

    await screen.findByText("backups.restore.errors")
    expect(document.body.textContent).toContain("transfers:incognitoHidden")
    expect(document.body.innerHTML).not.toContain("Planted")
  })

  it("shows the progress of a restore that still runs when the dialog opens again, and keeps Execute off until it ends", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setInterval", "clearInterval"] })
    let running = false
    let finish: () => void = () => {}
    const restored = new Promise<void>(resolve => { finish = resolve })
    const plan = { mode: "incremental", runId: 10, instanceId: 1, categories: {}, tags: {}, torrents: { add: [{ manifest: { hash: "aaa111", name: "First Torrent", sizeBytes: 1024 } }] } }
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: 80 }],
        hasMore: false,
        ...(running ? { restore: { runId: 10, stage: "torrents", done: 17, total: 80 } } : {}),
      })),
      http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json(plan)),
      http.post("*/api/instances/:id/backups/runs/:runId/restore", async () => {
        running = true
        await restored
        running = false
        return HttpResponse.json({ mode: "incremental", runId: 10, instanceId: 1, dryRun: false, plan, applied: { categories: {}, tags: {}, torrents: { added: ["aaa111"] } } })
      })
    )
    renderPage()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.restoreFromLatest" })
    await waitFor(() => expect(restoreBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(restoreBtn)
    await screen.findByText("First Torrent")
    fireEvent.click(screen.getByRole("switch", { name: "backups.restore.dryRun" }))
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.execute" }))
    fireEvent.click(await screen.findByRole("button", { name: "backups.restore.confirm.action" }))
    await vi.waitFor(async () => {
      await nextPoll()
      expect(screen.getByRole("status")).toBeTruthy()
    })

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(restoreBtn)
    await screen.findByText("First Torrent")

    expect(screen.getByRole("status").textContent).toBe("backups.restore.progress.torrents")
    expect(screen.getByRole("button", { name: "backups.restore.runDryRun" }).hasAttribute("disabled")).toBe(true)

    finish()
    await vi.waitFor(async () => {
      await nextPoll()
      expect(screen.queryByRole("status")).toBeNull()
    })
    expect(screen.getByRole("button", { name: "backups.restore.runDryRun" }).hasAttribute("disabled")).toBe(false)
    expect(screen.getByRole("button", { name: "backups.restore.refreshPlan" }).hasAttribute("disabled")).toBe(false)
  })

  it("says that a restore of the instance already runs when the server refuses a second one, and shows the progress of the running one", async () => {
    const toastError = vi.spyOn(toast, "error")
    let otherRunning = false
    let posts = 0
    const plan = { mode: "incremental", runId: 10, instanceId: 1, categories: {}, tags: {}, torrents: { add: [{ manifest: { hash: "abcdef0123456789abcdef0123456789abcdef01", name: "First Torrent", sizeBytes: 1024 } }] } }
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: 80 }],
        hasMore: false,
        ...(otherRunning ? { restore: { runId: 10, stage: "torrents", done: 5, total: 80 } } : {}),
      })),
      http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json(plan)),
      http.post("*/api/instances/:id/backups/runs/:runId/restore", () => {
        posts++
        return HttpResponse.json({ error: "A restore of this instance is already running" }, { status: 409 })
      })
    )
    renderPage()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.restoreFromLatest" })
    await waitFor(() => expect(restoreBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(restoreBtn)
    await screen.findByText("First Torrent")
    fireEvent.click(screen.getByRole("switch", { name: "backups.restore.dryRun" }))
    otherRunning = true
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.execute" }))
    fireEvent.click(await screen.findByRole("button", { name: "backups.restore.confirm.action" }))

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("backups.restore.alreadyRunning"))
    expect((await screen.findByRole("status", {}, { timeout: 3000 })).textContent).toBe("backups.restore.progress.torrents")
    expect(screen.getByRole("button", { name: "backups.restore.execute" }).hasAttribute("disabled")).toBe(true)
    expect(posts).toBe(1)

    otherRunning = false
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull(), { timeout: 3000 })
    expect(screen.getByRole("button", { name: "backups.restore.execute" }).hasAttribute("disabled")).toBe(false)
  })
  it("keeps a newer restore busy when the refusal of an older restore arrives late", async () => {
    const toastError = vi.spyOn(toast, "error")
    let refuseOlder: () => void = () => {}
    const olderRefused = new Promise<void>(resolve => { refuseOlder = resolve })
    let finishNewer: () => void = () => {}
    const newerFinished = new Promise<void>(resolve => { finishNewer = resolve })
    const plan = { mode: "incremental", runId: 10, instanceId: 1, categories: {}, tags: {}, torrents: { add: [{ manifest: { hash: "abcdef0123456789abcdef0123456789abcdef01", name: "First Torrent", sizeBytes: 1024 } }] } }
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: 80 }],
        hasMore: false,
      })),
      http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => HttpResponse.json(plan)),
      http.post("*/api/instances/:id/backups/runs/:runId/restore", async ({ request }) => {
        const body = await request.json() as { dryRun: boolean }
        if (!body.dryRun) {
          await olderRefused
          return HttpResponse.json({ error: "A restore of this instance is already running" }, { status: 409 })
        }
        await newerFinished
        return HttpResponse.json({ mode: "incremental", runId: 10, instanceId: 1, dryRun: true, plan, applied: { categories: {}, tags: {}, torrents: {} } })
      })
    )
    renderPage()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.restoreFromLatest" })
    await waitFor(() => expect(restoreBtn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(restoreBtn)
    await screen.findByText("First Torrent")
    fireEvent.click(screen.getByRole("switch", { name: "backups.restore.dryRun" }))
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.execute" }))
    fireEvent.click(await screen.findByRole("button", { name: "backups.restore.confirm.action" }))
    await screen.findByRole("button", { name: "backups.restore.applying" })

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    fireEvent.click(restoreBtn)
    await screen.findByText("First Torrent")
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.runDryRun" }))
    await screen.findByRole("button", { name: "backups.restore.executing" })

    refuseOlder()
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("backups.restore.alreadyRunning"))
    expect(screen.getByRole("button", { name: "backups.restore.executing" }).hasAttribute("disabled")).toBe(true)

    finishNewer()
    await waitFor(() => expect(screen.getByRole("button", { name: "backups.restore.runDryRun" }).hasAttribute("disabled")).toBe(false))
  })

  it("offers Restore only on a backup that succeeded, also when it holds no torrents", async () => {
    const statuses = ["success", "failed", "canceled", "pending", "running"]
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: statuses.map((status, i) => ({ id: 20 - i, instanceId: 1, kind: "manual", status, requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", totalBytes: 0, torrentCount: 0 })),
        hasMore: false,
      }))
    )
    renderPage()

    const buttons = await screen.findAllByRole("button", { name: "backups.history.actions.restoreFromBackup" })
    expect(buttons.map(button => button.hasAttribute("disabled"))).toEqual([false, true, true, true, true])
  })

  it("says that the backup lost its torrent list when the server refuses it, and then offers no dry run", async () => {
    let listLost = false
    const plan = { mode: "incremental", runId: 10, instanceId: 1, categories: {}, tags: {}, torrents: { add: [{ manifest: { hash: "abcdef0123456789abcdef0123456789abcdef01", name: "First Torrent", sizeBytes: 1024 } }] } }
    const toastError = vi.spyOn(toast, "error")
    const refusal = () => HttpResponse.json({ error: "This backup has no saved torrent list, so qui cannot restore it", code: "backup_list_missing" }, { status: 409 })
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "A", host: "http://a.test", connected: true }])),
      http.get("*/api/instances/:id/capabilities", () => HttpResponse.json({ supportsTorrentExport: true })),
      http.get("*/api/instances/:id/backups/settings", () => HttpResponse.json(settings)),
      http.get("*/api/instances/:id/backups/runs", () => HttpResponse.json({
        runs: [{ id: 10, instanceId: 1, kind: "manual", status: "success", requestedBy: "ui", requestedAt: "2026-11-27T00:00:00Z", completedAt: "2026-11-27T00:01:00Z", totalBytes: 3072, torrentCount: 80 }],
        hasMore: false,
      })),
      http.post("*/api/instances/:id/backups/runs/:runId/restore/preview", () => listLost ? refusal() : HttpResponse.json(plan)),
      http.post("*/api/instances/:id/backups/runs/:runId/restore", refusal)
    )
    renderPage()

    const restoreBtn = await screen.findByRole("button", { name: "backups.history.actions.restoreFromBackup" })
    fireEvent.click(restoreBtn)
    await screen.findByText("First Torrent")
    fireEvent.click(screen.getByRole("button", { name: "backups.restore.runDryRun" }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("backups.restore.noTorrentList"))

    fireEvent.click(screen.getByRole("button", { name: "actions.close" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    listLost = true
    fireEvent.click(restoreBtn)
    await screen.findByText("backups.restore.noTorrentList")
    expect(screen.getByRole("button", { name: "backups.restore.runDryRun" }).hasAttribute("disabled")).toBe(true)
  })
})
