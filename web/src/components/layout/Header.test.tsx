/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, expect, it } from "vitest"

import { OpenSidebarButton } from "@/components/layout/Header"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { LatestRelease } from "@/types"
import { server } from "@/test/msw/server"

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }
const newer = { tag_name: "v1.39.0", html_url: "https://example.invalid/releases/v1.39.0", published_at: "2026-12-02T10:00:00Z", body: "Newer notes" }

let prompt: boolean

beforeEach(() => {
  prompt = true
  server.use(
    http.get("*/api/system-notices", () => HttpResponse.json([])),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt }))
  )
})

function renderButton(update: LatestRelease | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["latest-version"], update)
  client.setQueryData(["whats-new"], { ...running, prompt })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <OpenSidebarButton open={false} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function infoMark(button: HTMLElement) {
  return button.querySelector("span.bg-info")
}

it("marks the sidebar button and names What's new in its tooltip while the prompt waits", async () => {
  renderButton(null)

  const button = await screen.findByRole("button", { name: "Show sidebar, What's new" })
  expect(infoMark(button)).toBeTruthy()

  fireEvent.pointerEnter(button, { pointerType: "mouse" })
  fireEvent.pointerMove(button, { pointerType: "mouse" })
  await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("Show sidebarWhat's new"))
})

it("leaves the sidebar button unmarked once the prompt was dismissed", async () => {
  prompt = false
  renderButton(null)

  const button = screen.getByRole("button", { name: "Show sidebar" })
  expect(infoMark(button)).toBeNull()
})

it("marks the update in place of What's new when an update is available", async () => {
  renderButton(newer)

  const button = await screen.findByRole("button", { name: "Show sidebar, Update Available" })
  expect(infoMark(button)).toBeNull()
  expect(button.querySelector("span.bg-success")).toBeTruthy()
})
