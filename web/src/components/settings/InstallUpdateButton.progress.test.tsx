/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { InstallUpdateButton } from "@/components/settings/InstallUpdateButton"
import { useSelfUpdate } from "@/hooks/useSelfUpdate"
import { server } from "@/test/msw/server"
import type { SelfUpdateProgress } from "@/types"

const i18n = vi.hoisted(() => ({
  t: (key: string, options?: Record<string, unknown>) => [key, ...Object.values(options ?? {})].join(" "),
}))
vi.mock("react-i18next", async (importOriginal) => ({ ...await importOriginal<typeof import("react-i18next")>(), useTranslation: () => i18n }))

let progress: SelfUpdateProgress = { stage: "idle", receivedBytes: 0, totalBytes: 0 }

function Harness() {
  const selfUpdate = useSelfUpdate()
  return <InstallUpdateButton selfUpdate={selfUpdate} release={{ tag_name: "v1.31.0" }} />
}

function renderButton() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/settings"] }) })
  return render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    </RouterContextProvider>
  )
}

beforeEach(() => {
  progress = { stage: "idle", receivedBytes: 0, totalBytes: 0 }
  server.use(
    http.get("*/api/version", () => HttpResponse.json({ version: "1.30.0", selfUpdate: true, selfUpdateUnavailableReason: "", restart: true })),
    http.get("*/api/application/info", () => HttpResponse.json({ startedAt: "2026-09-28T20:00:00Z", version: "1.30.0" })),
    http.get("*/api/system/update", () => HttpResponse.json(progress)),
    http.post("*/api/system/update", () => new Promise<never>(() => {}))
  )
})

describe("Install update progress", () => {
  it("names each step the server reports and shows the download percent", async () => {
    renderButton()
    const button = (await screen.findByText("application.update.button")).closest("button")
    await vi.waitFor(() => expect(button?.disabled).toBe(false))
    fireEvent.click(screen.getByText("application.update.button"))
    progress = { stage: "checking", receivedBytes: 0, totalBytes: 0 }
    fireEvent.click(screen.getByText("application.update.confirm"))

    expect(await screen.findByText("application.update.stages.checking v1.31.0")).toBeTruthy()
    expect(screen.queryByRole("progressbar")).toBeNull()

    progress = { stage: "downloading", receivedBytes: 13_000_000, totalBytes: 31_457_280 }
    expect(await screen.findByText("application.update.stages.downloadingPercent v1.31.0 41")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("41")

    progress = { stage: "installing", receivedBytes: 0, totalBytes: 0 }
    expect(await screen.findByText("application.update.stages.installing v1.31.0")).toBeTruthy()
    expect(screen.queryByRole("progressbar")).toBeNull()
  })

  it("shows the step without a percent while the progress reads fail", async () => {
    renderButton()
    const button = (await screen.findByText("application.update.button")).closest("button")
    await vi.waitFor(() => expect(button?.disabled).toBe(false))
    fireEvent.click(screen.getByText("application.update.button"))
    progress = { stage: "downloading", receivedBytes: 13_000_000, totalBytes: 31_457_280 }
    fireEvent.click(screen.getByText("application.update.confirm"))
    expect(await screen.findByText("application.update.stages.downloadingPercent v1.31.0 41")).toBeTruthy()

    server.use(http.get("*/api/system/update", () => HttpResponse.json({ error: "qui is busy" }, { status: 500 })))

    expect(await screen.findByText("application.update.stages.downloading v1.31.0", undefined, { timeout: 5000 })).toBeTruthy()
    expect(screen.queryByRole("progressbar")).toBeNull()
  })
})
