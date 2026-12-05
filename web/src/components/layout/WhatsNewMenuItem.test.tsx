/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useSearch } from "@tanstack/react-router"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeAll, beforeEach, expect, it, vi } from "vitest"

import { WhatsNewMenuItem, WhatsNewTabBadge } from "@/components/layout/WhatsNewMenuItem"
import { ApplicationInfoPanel } from "@/components/settings/ApplicationSettings"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { TooltipProvider } from "@/components/ui/tooltip"
import { loadWhatsNewDialog } from "@/components/whats-new/warm"
import "@/i18n"
import type { LatestRelease } from "@/types"
import { server } from "@/test/msw/server"

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }
const newer = { tag_name: "v1.39.0", html_url: "https://example.invalid/releases/v1.39.0", published_at: "2026-12-02T10:00:00Z", body: "Newer notes" }
const ENTRY = /^What.s new\s*Updated to v1\.38\.0$/

let prompt: boolean
let dismissals: number
let latest: LatestRelease | null

beforeAll(async () => {
  await loadWhatsNewDialog()
})

beforeEach(() => {
  prompt = true
  dismissals = 0
  latest = null
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json({ version: "1.38.0", checkForUpdates: true, database: { engine: "sqlite", target: "" }, experimentalFeatures: [] })),
    http.get("*/api/auth/me", () => HttpResponse.json({ username: "demo", auth_method: "builtin" })),
    http.get("*/api/update-channel", () => HttpResponse.json({ channel: "stable", buildChannel: "stable" })),
    http.get("*/api/version/latest", () => latest ? HttpResponse.json(latest) : new HttpResponse(null, { status: 204 })),
    http.get("*/api/version", () => HttpResponse.json({ version: "1.38.0", updateAvailable: false, selfUpdate: false, selfUpdateUnavailableReason: "container", restart: false })),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt })),
    http.delete("*/api/version/whats-new/prompt", () => {
      dismissals++
      prompt = false
      return new HttpResponse(null, { status: 204 })
    })
  )
})

function SettingsTab() {
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>
        <span className="relative">
          Settings
          <WhatsNewTabBadge />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <WhatsNewMenuItem />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SettingsPage() {
  const search: { modal?: string } = useSearch({ strict: false })
  return <ApplicationInfoPanel openWhatsNew={search.modal === "running-notes" ? "running" : search.modal === "whats-new" ? "newest" : undefined} onWhatsNewOpened={() => {}} />
}

function renderSettingsTab(update: LatestRelease | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["latest-version"], update)
  client.setQueryData(["whats-new"], { ...running, prompt })
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <SettingsTab />
        <Outlet />
      </>
    ),
    staticData: { title: null },
  })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", staticData: { title: null } }),
    createRoute({ getParentRoute: () => rootRoute, path: "/settings", component: SettingsPage, staticData: { title: null } }),
  ])
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/"] }) })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function badge() {
  return screen.getByRole("button", { name: "Settings", hidden: true }).querySelector("svg.lucide-scroll-text")
}

it("shows the badge in the info color on the Settings tab and the entry in its menu while the prompt waits", async () => {
  renderSettingsTab(null)

  const entry = await screen.findByRole("menuitem", { name: ENTRY })
  expect(entry.getAttribute("href")).toBe("/settings?tab=application&modal=running-notes")
  expect(entry.className).toContain("text-info")
  expect(entry.querySelector("svg.lucide-scroll-text")).not.toBeNull()
  expect(badge()?.parentElement?.className).toContain("bg-info")
})

it("shows neither the badge nor the entry once the prompt was dismissed", async () => {
  prompt = false
  renderSettingsTab(null)

  await screen.findByRole("menu")
  expect(screen.queryByRole("menuitem", { name: ENTRY })).toBeNull()
  expect(badge()).toBeNull()
})

it("shows neither the badge nor the entry when an update is available", async () => {
  renderSettingsTab(newer)

  await screen.findByRole("menu")
  expect(screen.queryByRole("menuitem", { name: ENTRY })).toBeNull()
  expect(badge()).toBeNull()
})

it("opens the notes of the running version from the entry, and the badge and the entry go away", async () => {
  renderSettingsTab(null)

  fireEvent.click(await screen.findByRole("menuitem", { name: ENTRY }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.38.0")).toBeTruthy()
  await vi.waitFor(() => expect(dismissals).toBe(1))
  await vi.waitFor(() => expect(badge()).toBeNull())
  expect(screen.queryByRole("menuitem", { name: ENTRY })).toBeNull()
})

it("opens the notes of the version that the entry names when Settings finds a newer release first", async () => {
  latest = newer
  renderSettingsTab(null)

  fireEvent.click(await screen.findByRole("menuitem", { name: ENTRY }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.38.0")).toBeTruthy()
  await vi.waitFor(() => expect(dismissals).toBe(1))
})
