/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { act, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, expect, it, vi } from "vitest"

import { ApplicationInfoPanel } from "@/components/settings/ApplicationSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { LatestRelease } from "@/types"
import { server } from "@/test/msw/server"

let client: QueryClient

afterEach(() => {
  vi.useRealTimers()
  client.clear()
})

const appInfo = {
  version: "1.30.0",
  checkForUpdates: true,
  database: { engine: "sqlite", target: "" },
  experimentalFeatures: [],
}

const release = { tag_name: "v1.31.1", html_url: "https://example.invalid/releases/v1.31.1", published_at: "2026-11-30T10:00:00Z", body: "Notes" }

let latest: () => Response

function renderPanel(answer: () => Response, options: { bannerRelease?: LatestRelease; bannerUpdatedAt?: number; onWhatsNewOpened?: () => void } = {}) {
  latest = answer
  let latestRequests = 0
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json(appInfo)),
    http.get("*/api/auth/me", () => HttpResponse.json({ username: "demo", auth_method: "builtin" })),
    http.get("*/api/update-channel", () => HttpResponse.json({ channel: "stable", buildChannel: "stable" })),
    http.get("*/api/version/latest", () => {
      latestRequests++
      return latest()
    })
  )
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
  if (options.bannerRelease) client.setQueryData(["latest-version"], options.bannerRelease, { updatedAt: options.bannerUpdatedAt })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/settings"] }) })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ApplicationInfoPanel openWhatsNew={options.onWhatsNewOpened !== undefined} onWhatsNewOpened={options.onWhatsNewOpened ?? (() => {})} />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
  return { latestRequests: () => latestRequests }
}

it("says it could not check when no update check has succeeded on the server", async () => {
  const { latestRequests } = renderPanel(() => HttpResponse.json({ error: "No update check has succeeded" }, { status: 503 }))

  expect(await screen.findByText("Could not check")).toBeTruthy()
  expect(screen.getByText("No update check has succeeded")).toBeTruthy()
  expect(screen.queryByText("Up to date")).toBeNull()
  expect(latestRequests()).toBe(1)
})

it("says it could not check when the request from the browser fails", async () => {
  renderPanel(() => HttpResponse.error())

  expect(await screen.findByText("Could not check")).toBeTruthy()
  expect(screen.getByText("The request to qui failed")).toBeTruthy()
  expect(screen.queryByText("No update check has succeeded")).toBeNull()
})

it("says up to date after a check that found no newer release", async () => {
  renderPanel(() => new HttpResponse(null, { status: 204 }))

  expect(await screen.findByText("Up to date")).toBeTruthy()
  expect(screen.queryByText("Could not check")).toBeNull()
})

it("says an update is available when the check found a newer release", async () => {
  renderPanel(() => HttpResponse.json(release))

  expect(await screen.findByText("Available update")).toBeTruthy()
  expect(screen.getByText("v1.31.1")).toBeTruthy()
  expect(screen.queryByText("Could not check")).toBeNull()
})

it("says it could not check when a refresh fails after it found a newer release", async () => {
  renderPanel(() => HttpResponse.json(release))
  expect(await screen.findByText("Available update")).toBeTruthy()

  latest = () => HttpResponse.error()
  await act(() => client.refetchQueries({ queryKey: ["latest-version", "update-check"] }))

  expect(await screen.findByText("Could not check")).toBeTruthy()
  expect(screen.getByText("The request to qui failed")).toBeTruthy()
})

it("asks again every two minutes, so it learns of a check that succeeded later", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  renderPanel(() => HttpResponse.json({ error: "No update check has succeeded" }, { status: 503 }))
  expect(await screen.findByText("Could not check")).toBeTruthy()

  latest = () => HttpResponse.json(release)
  await act(() => vi.advanceTimersByTimeAsync(2 * 60 * 1000))

  expect(await screen.findByText("Available update")).toBeTruthy()
})

it("shows a release that the sidebar learned after the last answer of the tab", async () => {
  renderPanel(() => new HttpResponse(null, { status: 204 }))
  expect(await screen.findByText("Up to date")).toBeTruthy()

  act(() => {
    client.setQueryData(["latest-version"], release)
  })

  expect(await screen.findByText("Available update")).toBeTruthy()
  expect(screen.getByText("v1.31.1")).toBeTruthy()
})

it("says up to date when its own answer is newer than the release of the sidebar", async () => {
  renderPanel(() => new HttpResponse(null, { status: 204 }), { bannerRelease: release, bannerUpdatedAt: 1 })

  expect(await screen.findByText("Up to date")).toBeTruthy()
  expect(screen.queryByText("v1.31.1")).toBeNull()
})

it("opens the notes of the release that the sidebar knows before the tab has an answer", async () => {
  const onWhatsNewOpened = vi.fn()
  renderPanel(() => HttpResponse.json({ error: "No update check has succeeded" }, { status: 503 }), { bannerRelease: release, onWhatsNewOpened })

  expect(await screen.findByText("Could not check")).toBeTruthy()
  expect(onWhatsNewOpened).toHaveBeenCalled()
})

it("keeps its release when the sidebar later finds no update", async () => {
  renderPanel(() => HttpResponse.json(release))
  expect(await screen.findByText("Available update")).toBeTruthy()

  await act(async () => {
    client.setQueryData(["latest-version"], null, { updatedAt: Date.now() + 60_000 })
    await new Promise(resolve => setTimeout(resolve, 0))
  })

  expect(screen.getByText("Available update")).toBeTruthy()
  expect(screen.getByText("v1.31.1")).toBeTruthy()
})
