/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { ExperimentalFeature } from "@/types"
import { Settings } from "./Settings"

vi.mock("@/components/settings/ApplicationSettings", () => ({ ApplicationInfoPanel: () => <div data-testid="section-application" /> }))

function renderMcpTab(experimentalFeatures: ExperimentalFeature[]) {
  let mcpSettingsRead = false
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json({ authMode: "builtin", baseUrl: "/", experimentalFeatures })),
    http.get("*/api/mcp-settings", () => {
      mcpSettingsRead = true
      return HttpResponse.json({ enabled: false, allowDeletes: false })
    })
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/settings"] }) })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <Settings search={{ tab: "mcp" }} onSearchChange={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
  return { client, mcpSettingsRead: () => mcpSettingsRead }
}

it("shows no MCP tab while the Experimental feature mcp is off", async () => {
  const { client, mcpSettingsRead } = renderMcpTab([])

  await waitFor(() => expect(client.getQueryState(["application-info"])?.status).toBe("success"))
  expect(screen.getByTestId("section-application")).toBeTruthy()
  expect(screen.queryByRole("link", { name: "MCP" })).toBeNull()
  expect(screen.queryByRole("button", { name: "MCP" })).toBeNull()
  expect(screen.queryByRole("switch", { name: "MCP endpoint" })).toBeNull()
  expect(mcpSettingsRead()).toBe(false)
})

it("shows the MCP tab with the switch off while the Experimental feature is on and MCP is off", async () => {
  renderMcpTab(["mcp"])

  const toggle = await screen.findByRole("switch", { name: "MCP endpoint" })
  expect(toggle.getAttribute("aria-checked")).toBe("false")
  expect(screen.getByText(`${window.location.origin}/api/mcp`)).toBeTruthy()
})
