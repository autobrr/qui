/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, expect, it } from "vitest"

import { ApplicationInfoPanel } from "@/components/settings/ApplicationSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { server } from "@/test/msw/server"

let client: QueryClient

afterEach(() => {
  client.clear()
})

const appInfo = {
  version: "1.30.0",
  checkForUpdates: true,
  database: { engine: "sqlite", target: "" },
  experimentalFeatures: [],
}

function renderPanel(latest: () => Response) {
  let latestRequests = 0
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json(appInfo)),
    http.get("*/api/auth/me", () => HttpResponse.json({ username: "demo", auth_method: "builtin" })),
    http.get("*/api/version/latest", () => {
      latestRequests++
      return latest()
    })
  )
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/settings"] }) })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ApplicationInfoPanel openWhatsNew={false} onWhatsNewOpened={() => {}} />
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
  expect(screen.queryByText("Up to date")).toBeNull()
})

it("says up to date after a check that found no newer release", async () => {
  renderPanel(() => new HttpResponse(null, { status: 204 }))

  expect(await screen.findByText("Up to date")).toBeTruthy()
  expect(screen.queryByText("Could not check")).toBeNull()
})

it("says an update is available when the check found a newer release", async () => {
  renderPanel(() => HttpResponse.json({ tag_name: "v1.31.1", html_url: "https://example.invalid/releases/v1.31.1", published_at: "2026-11-30T10:00:00Z" }))

  expect(await screen.findByText("Update available")).toBeTruthy()
  expect(screen.getByText("v1.31.1")).toBeTruthy()
  expect(screen.queryByText("Could not check")).toBeNull()
})
