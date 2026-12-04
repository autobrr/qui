/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, expect, it, vi } from "vitest"

import { ApplicationInfoPanel } from "@/components/settings/ApplicationSettings"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { LatestRelease, RunningRelease } from "@/types"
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

let latest: () => Response | Promise<Response>

const runningRelease = { tag_name: "v1.30.0", html_url: "https://example.invalid/releases/v1.30.0", published_at: "2026-11-29T10:00:00Z", body: "Running notes", prompt: false }

function renderPanel(answer: () => Response | Promise<Response>, options: { bannerRelease?: LatestRelease; bannerUpdatedAt?: number; onWhatsNewOpened?: () => void; openWhatsNew?: "newest" | "running"; running?: RunningRelease } = {}) {
  latest = answer
  let latestRequests = 0
  let promptDismissals = 0
  let running = options.running
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json(appInfo)),
    http.get("*/api/auth/me", () => HttpResponse.json({ username: "demo", auth_method: "builtin" })),
    http.get("*/api/update-channel", () => HttpResponse.json({ channel: "stable", buildChannel: "stable" })),
    http.get("*/api/version/latest", () => {
      latestRequests++
      return latest()
    }),
    http.get("*/api/version/whats-new", () => running ? HttpResponse.json(running) : new HttpResponse(null, { status: 204 })),
    http.delete("*/api/version/whats-new/prompt", () => {
      promptDismissals++
      if (running) running = { ...running, prompt: false }
      return new HttpResponse(null, { status: 204 })
    })
  )
  client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })
  if (options.bannerRelease) client.setQueryData(["latest-version"], options.bannerRelease, { updatedAt: options.bannerUpdatedAt })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/settings"] }) })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ApplicationInfoPanel openWhatsNew={options.onWhatsNewOpened && (options.openWhatsNew ?? "newest")} onWhatsNewOpened={options.onWhatsNewOpened ?? (() => {})} />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
  return { latestRequests: () => latestRequests, promptDismissals: () => promptDismissals }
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

it("keeps the available update and names its notes while it checks again", async () => {
  renderPanel(() => HttpResponse.json(release))
  expect(await screen.findByText("Available update")).toBeTruthy()
  expect(screen.getByRole("button", { name: /Notes for v1\.31\.1/ })).toBeTruthy()

  let answer: (() => void) | undefined
  latest = () => new Promise<Response>((resolve) => {
    answer = () => resolve(HttpResponse.json(release))
  })
  const refetch = client.refetchQueries({ queryKey: ["latest-version", "update-check"] })
  await vi.waitFor(() => expect(answer).toBeDefined())

  expect(screen.getByText("Available update")).toBeTruthy()
  expect(screen.queryByText("Checking…")).toBeNull()
  answer?.()
  await act(() => refetch)
})

it("shows the Runtime, Authentication, and Storage cards while the application info loads", async () => {
  renderPanel(() => HttpResponse.json(release))

  expect(screen.getByText("Runtime")).toBeTruthy()
  expect(screen.getByText("Authentication")).toBeTruthy()
  expect(screen.getByText("Storage")).toBeTruthy()
  expect(screen.queryByText("Uptime")).toBeNull()
  expect(await screen.findByText("Uptime")).toBeTruthy()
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

it("shows no What's new button by the version when qui has no notes of the running version", async () => {
  renderPanel(() => new HttpResponse(null, { status: 204 }))

  expect(await screen.findByText("Up to date")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "What's new" })).toBeNull()
})

it("opens the notes of the running version from the button by the version", async () => {
  renderPanel(() => new HttpResponse(null, { status: 204 }), { running: runningRelease })

  expect(await screen.findByText("Up to date")).toBeTruthy()
  fireEvent.click(await screen.findByRole("button", { name: "What's new" }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.30.0")).toBeTruthy()
  expect(within(dialog).getByText(/^Released /)).toBeTruthy()
  expect(within(dialog).queryByText(/You're on/)).toBeNull()
  expect(within(dialog).queryByRole("button", { name: "Install update" })).toBeNull()
})

it("opens the notes of the running version from the What's new link when no update is available", async () => {
  const onWhatsNewOpened = vi.fn()
  renderPanel(() => new HttpResponse(null, { status: 204 }), { running: runningRelease, onWhatsNewOpened })

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.30.0")).toBeTruthy()
  expect(onWhatsNewOpened).toHaveBeenCalled()
})

it("opens the newer release from the What's new link when an update is available", async () => {
  const onWhatsNewOpened = vi.fn()
  renderPanel(() => HttpResponse.json(release), { running: runningRelease, onWhatsNewOpened })

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.31.1")).toBeTruthy()
  expect(within(dialog).getByText(/You're on/)).toBeTruthy()
  expect(onWhatsNewOpened).toHaveBeenCalled()
})

it("opens the notes of the running version from the sidebar version link when an update is available", async () => {
  const onWhatsNewOpened = vi.fn()
  renderPanel(() => HttpResponse.json(release), { running: runningRelease, onWhatsNewOpened, openWhatsNew: "running" })

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.30.0")).toBeTruthy()
  expect(within(dialog).queryByText(/You're on/)).toBeNull()
  expect(onWhatsNewOpened).toHaveBeenCalled()
})

it("dismisses the What's new prompt when the button by the version opens the notes", async () => {
  const { promptDismissals } = renderPanel(() => new HttpResponse(null, { status: 204 }), { running: { ...runningRelease, prompt: true } })

  fireEvent.click(await screen.findByRole("button", { name: "What's new" }))

  expect(await screen.findByRole("dialog")).toBeTruthy()
  await vi.waitFor(() => expect(promptDismissals()).toBe(1))
})

it("dismisses the What's new prompt when the What's new link opens the notes of the running version", async () => {
  const { promptDismissals } = renderPanel(() => new HttpResponse(null, { status: 204 }), { running: { ...runningRelease, prompt: true }, onWhatsNewOpened: vi.fn() })

  expect(await screen.findByRole("dialog")).toBeTruthy()
  await vi.waitFor(() => expect(promptDismissals()).toBe(1))
})

it("sends no dismiss when no What's new prompt waits", async () => {
  const { promptDismissals } = renderPanel(() => new HttpResponse(null, { status: 204 }), { running: runningRelease })

  fireEvent.click(await screen.findByRole("button", { name: "What's new" }))

  expect(await screen.findByRole("dialog")).toBeTruthy()
  expect(promptDismissals()).toBe(0)
})
