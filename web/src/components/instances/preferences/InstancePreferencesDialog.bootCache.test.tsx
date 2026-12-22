/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { HardlinkModeSettings } from "@/components/cross-seed/HardlinkModeSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { clearBootCache, readCachedInstances, saveCachedInstances } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import { server } from "@/test/msw/server"
import type { InstanceResponse } from "@/types"

import { InstancePreferencesDialog } from "./InstancePreferencesDialog"
import { ReannounceOverview } from "./ReannounceOverview"
import { TrackerReannounceForm } from "./TrackerReannounceForm"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useActivityStream: () => {} }))

const fullInstance: InstanceResponse = {
  id: 1,
  name: "seedbox",
  host: "http://qbit.example.internal:8080",
  username: "qbit-admin",
  basicUsername: "proxy-user",
  hasApiKey: false,
  tlsSkipVerify: false,
  hasLocalFilesystemAccess: true,
  capabilities: { read: true, write: true, identity: true, trustedIdentity: true, content: true },
  filesystemMode: "local",
  useHardlinks: true,
  hardlinkBaseDir: "/data/cross-seed",
  hardlinkDirPreset: "flat",
  useReflinks: false,
  fallbackToRegularMode: false,
  sortOrder: 0,
  isActive: true,
  connected: true,
  hasDecryptionError: false,
  connectionStatus: "connected",
  sshHost: "ssh.example.internal",
  sshPort: 2222,
  sshUsername: "deploy",
  sshHostKeyPinned: true,
  reannounceSettings: {
    enabled: true,
    initialWaitSeconds: 15,
    reannounceIntervalSeconds: 10,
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
}

beforeEach(() => {
  localStorage.clear()
  clearBootCache()
  setSignedInHint(true)
  saveCachedInstances([fullInstance])
})

afterEach(() => {
  cleanup()
  clearBootCache()
  localStorage.clear()
  vi.clearAllMocks()
})

describe("Editable instance forms with trimmed boot-cache snapshot", () => {
  it("withholds InstanceConnectionForm until fresh instances arrive so saving cannot wipe credentials", async () => {
    let resolveInstances!: (instances: InstanceResponse[]) => void
    const instancesPromise = new Promise<InstanceResponse[]>((resolve) => {
      resolveInstances = resolve
    })
    const savedBodies: Record<string, unknown>[] = []

    server.use(
      http.get("*/api/instances", async () => HttpResponse.json(await instancesPromise)),
      http.get("*/api/instances/1/preferences", () => HttpResponse.json([])),
      http.get("*/api/instances/1/capabilities", () => HttpResponse.json({ webAPIVersion: "2.15.1" })),
      http.put("*/api/instances/1", async ({ request }) => {
        savedBodies.push(await request.json() as Record<string, unknown>)
        return HttpResponse.json(fullInstance)
      }),
      http.post("*/api/instances/1/test", () => HttpResponse.json({ connected: true, message: "ok" }))
    )

    const cached = readCachedInstances()![0]
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <InstancePreferencesDialog open onOpenChange={() => {}} instanceId={1} instanceName="seedbox" instance={cached} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(screen.queryByRole("button", { name: /save changes/i })).toBeNull()

    resolveInstances([fullInstance])

    const saveButton = await screen.findByRole("button", { name: /save changes/i })
    await waitFor(() => {
      expect(screen.getByDisplayValue("http://qbit.example.internal:8080")).toBeTruthy()
      expect(screen.getByDisplayValue("qbit-admin")).toBeTruthy()
      expect(screen.getByDisplayValue("proxy-user")).toBeTruthy()
    })

    await userEvent.click(saveButton)

    await waitFor(() => expect(savedBodies).toHaveLength(1))
    expect(savedBodies[0]).toMatchObject({
      host: "http://qbit.example.internal:8080",
      username: "qbit-admin",
      basicUsername: "proxy-user",
    })
  })

  it("withholds HardlinkModeSettings, ReannounceOverview, and TrackerReannounceForm until fresh instances arrive", async () => {
    let resolveInstances!: (instances: InstanceResponse[]) => void
    const instancesPromise = new Promise<InstanceResponse[]>((resolve) => {
      resolveInstances = resolve
    })

    server.use(
      http.get("*/api/instances", async () => HttpResponse.json(await instancesPromise)),
      http.get("*/api/cross-seed/routes", () => HttpResponse.json([])),
      http.get("*/api/instances/1/trackers", () => HttpResponse.json({})),
      http.get("*/api/instances/1/categories", () => HttpResponse.json({})),
      http.get("*/api/instances/1/tags", () => HttpResponse.json([])),
      http.get("*/api/instances/1/reannounce/activity", () => HttpResponse.json([])),
      http.get("*/api/tracker-customizations", () => HttpResponse.json([])),
      http.get("*/api/tracker-icons", () => HttpResponse.json({}))
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <HardlinkModeSettings />
          <ReannounceOverview />
          <TrackerReannounceForm instanceId={1} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(screen.queryByRole("switch")).toBeNull()
    expect(screen.queryByRole("button", { name: /save settings/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /seedbox/i })).toBeNull()

    resolveInstances([fullInstance])

    await waitFor(() => {
      const switches = screen.getAllByRole("switch")
      expect(switches.length).toBeGreaterThanOrEqual(2)
      expect(switches.some((el) => el.getAttribute("aria-checked") === "true")).toBe(true)
    })

    await userEvent.click(await screen.findByRole("button", { name: /seedbox.*hardlink/i }))
    await waitFor(() => {
      expect(screen.getByDisplayValue("/data/cross-seed")).toBeTruthy()
    })
  })

  it("shows an error alert with Retry instead of staying stuck loading when /api/instances fails", async () => {
    let shouldFail = true

    server.use(
      http.get("*/api/instances", () => {
        if (shouldFail) {
          return HttpResponse.json({ error: "database busy" }, { status: 500 })
        }
        return HttpResponse.json([fullInstance])
      }),
      http.get("*/api/cross-seed/routes", () => HttpResponse.json([])),
      http.get("*/api/instances/1/trackers", () => HttpResponse.json({})),
      http.get("*/api/instances/1/categories", () => HttpResponse.json({})),
      http.get("*/api/instances/1/tags", () => HttpResponse.json([])),
      http.get("*/api/instances/1/reannounce/activity", () => HttpResponse.json([])),
      http.get("*/api/tracker-customizations", () => HttpResponse.json([])),
      http.get("*/api/tracker-icons", () => HttpResponse.json({}))
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <HardlinkModeSettings />
          <ReannounceOverview />
          <TrackerReannounceForm instanceId={1} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(screen.getAllByRole("alert")).toHaveLength(3)
      expect(screen.getAllByRole("button", { name: /try again/i })).toHaveLength(3)
    })
    const retryButtons = screen.getAllByRole("button", { name: /try again/i })

    shouldFail = false
    await userEvent.click(retryButtons[0])

    await waitFor(() => {
      expect(screen.queryAllByRole("alert")).toHaveLength(0)
      expect(screen.getAllByRole("switch").some((el) => el.getAttribute("aria-checked") === "true")).toBe(true)
    })
  })
})
