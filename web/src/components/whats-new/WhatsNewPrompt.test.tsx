/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { UpdateBanner } from "@/components/ui/UpdateBanner"
import "@/i18n"
import type { LatestRelease } from "@/types"
import { server } from "@/test/msw/server"

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }
const newer = { tag_name: "v1.39.0", html_url: "https://example.invalid/releases/v1.39.0", published_at: "2026-12-02T10:00:00Z", body: "Newer notes" }
const PROMPT_ROW = "What's new Updated to v1.38.0"

let prompt: boolean
let update: LatestRelease | null
let dismissals: number

beforeEach(() => {
  prompt = true
  update = null
  dismissals = 0
  server.use(
    http.get("*/api/version/latest", () => update ? HttpResponse.json(update) : new HttpResponse(null, { status: 204 })),
    http.get("*/api/version", () => HttpResponse.json({ version: "1.38.0", updateAvailable: false, selfUpdate: false, selfUpdateUnavailableReason: "container", restart: false })),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt })),
    http.delete("*/api/version/whats-new/prompt", () => {
      dismissals++
      prompt = false
      return new HttpResponse(null, { status: 204 })
    })
  )
})

function renderSidebarRow(props: { iconOnly?: boolean; installInSettings?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/"] }) })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <UpdateBanner {...props} />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
  return { router, client }
}

it("shows the What's new prompt while it waits", async () => {
  renderSidebarRow()

  expect(await screen.findByRole("button", { name: PROMPT_ROW })).toBeTruthy()
})

it("shows no What's new prompt once it was dismissed", async () => {
  prompt = false
  const { client } = renderSidebarRow()

  await vi.waitFor(() => expect(client.getQueryData(["whats-new"])).toEqual({ ...running, prompt: false }))
  expect(screen.queryByRole("button", { name: PROMPT_ROW })).toBeNull()
  expect(screen.queryByRole("link", { name: "What's new" })).toBeNull()
})

it("shows the update row in place of the What's new prompt when a newer release exists", async () => {
  update = newer
  renderSidebarRow()

  expect(await screen.findByRole("button", { name: "Update Available v1.39.0" })).toBeTruthy()
  expect(screen.queryByRole("button", { name: PROMPT_ROW })).toBeNull()
  expect(screen.queryByText("Updated to v1.38.0")).toBeNull()
})

it("opens the notes of the running version from the row and dismisses the prompt", async () => {
  renderSidebarRow()

  fireEvent.click(await screen.findByRole("button", { name: PROMPT_ROW }))

  const dialog = await screen.findByRole("dialog")
  expect(within(dialog).getByText("What's new in v1.38.0")).toBeTruthy()
  expect(within(dialog).queryByText(/You're on/)).toBeNull()
  await vi.waitFor(() => expect(dismissals).toBe(1))
  expect(screen.queryByRole("button", { name: PROMPT_ROW })).toBeNull()
})

it("dismisses the prompt from its close button without opening the notes", async () => {
  renderSidebarRow()
  await screen.findByRole("button", { name: PROMPT_ROW })

  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))

  await vi.waitFor(() => expect(dismissals).toBe(1))
  expect(screen.queryByRole("button", { name: PROMPT_ROW })).toBeNull()
  expect(screen.queryByRole("dialog")).toBeNull()
})

it("shows a sparkle icon that links to the notes when the sidebar is collapsed", async () => {
  renderSidebarRow({ iconOnly: true })

  const icon = await screen.findByRole("link", { name: "What's new" })
  expect(icon.getAttribute("href")).toBe("/settings?tab=application&modal=whats-new")
  expect(icon.closest("[inert]")).toBeNull()
  expect(icon.querySelector("svg.lucide-sparkles")).toBeTruthy()
  expect(screen.getByRole("button", { name: PROMPT_ROW }).closest("[inert]")).toBeTruthy()
})

it("sends the row to What's new in Settings when the sidebar is a flyout", async () => {
  const { router } = renderSidebarRow({ installInSettings: true })

  const row = await screen.findByRole("link", { name: PROMPT_ROW })
  fireEvent.click(row)

  await vi.waitFor(() => expect(router.state.location.search).toEqual({ tab: "application", modal: "whats-new" }))
  expect(screen.queryByRole("dialog")).toBeNull()
})
