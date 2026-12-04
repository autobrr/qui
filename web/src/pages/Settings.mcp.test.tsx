/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { toast } from "sonner"
import { expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { server } from "@/test/msw/server"
import { Settings } from "./Settings"

vi.mock("@/components/settings/ApplicationSettings", () => ({ ApplicationInfoPanel: () => <div data-testid="section-application" /> }))

function renderMcpTab(authMode = "builtin", enabled = false, allowDeletes = false) {
  const writes: unknown[] = []
  let stored = { enabled, allowDeletes }
  server.use(
    http.get("*/api/application/info", () => HttpResponse.json({ authMode, baseUrl: "/", experimentalFeatures: [] })),
    http.get("*/api/mcp-settings", () => HttpResponse.json(stored)),
    http.put("*/api/mcp-settings", async ({ request }) => {
      const change = await request.json()
      writes.push(change)
      stored = { ...stored, ...(change as object) }
      return HttpResponse.json(stored)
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
  return { writes }
}

it("shows the MCP tab with the switch off on a new install", async () => {
  renderMcpTab()

  expect(screen.getByRole("button", { name: "MCP" })).toBeTruthy()
  const toggle = await screen.findByRole("switch", { name: "MCP endpoint" })
  expect(toggle.getAttribute("aria-checked")).toBe("false")
  expect(screen.getByText(`${window.location.origin}/api/mcp`)).toBeTruthy()
  expect(screen.getByText("Turn the MCP endpoint on first, then pick your MCP client and copy its setup.")).toBeTruthy()
  expect(screen.getByRole("link", { name: "Docs" }).getAttribute("href")).toBe("https://getqui.com/docs/features/mcp")
})

const pickClient = (name: string) => fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 })
const stepText = () => document.querySelector("pre")?.parentElement?.previousElementSibling?.textContent?.replaceAll("\u00a0", " ")
const setupText = () => document.querySelector("pre")?.textContent

it("shows the setup of one client at a time, and opens on Claude Code", async () => {
  renderMcpTab("builtin", true)
  const address = `${window.location.origin}/api/mcp`

  await screen.findByRole("tablist", { name: "MCP client" })
  expect(await screen.findByText("Pick your MCP client and copy its setup.")).toBeTruthy()
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Claude Code", "Codex", "Grok Build", "VS Code", "T3 Code"])
  expect(document.querySelectorAll("pre")).toHaveLength(1)
  expect(stepText()).toBe("Run this in a terminal, with an API key in place of YOUR_API_KEY.")
  expect(setupText()).toBe(`claude mcp add --transport http qui \\\n  '${address}' \\\n  --header "X-API-Key: YOUR_API_KEY"`)

  pickClient("Codex")
  expect(document.querySelectorAll("pre")).toHaveLength(1)
  expect(stepText()).toBe("Add this to ~/.codex/config.toml, with an API key in place of YOUR_API_KEY.")
  expect(setupText()).toContain("[mcp_servers.qui]")

  pickClient("Grok Build")
  expect(stepText()).toBe("Add this to ~/.cursor/mcp.json, with an API key in place of YOUR_API_KEY.")

  pickClient("VS Code")
  expect(stepText()).toBe("Add this to ~/.copilot/mcp-config.json, and set QUI_API_KEY to an API key in the environment that VS Code runs in.")
  expect(setupText()).toContain("\"X-API-Key\": \"${QUI_API_KEY}\"")

  pickClient("T3 Code")
  expect(stepText()).toBe("Add this to ~/.t3/userdata/settings.json, and set QUI_API_KEY to an API key in the environment that T3 Code runs in. Needs T3 Code 0.1.14 or later.")
  expect(setupText()).toContain("\"X-API-Key\": \"${QUI_API_KEY}\"")

  expect(screen.getByText("For another client, use Streamable HTTP with the address and header above.")).toBeTruthy()
})

it("asks for no API key in any setup while authentication is turned off", async () => {
  renderMcpTab("disabled")

  await screen.findByRole("tablist", { name: "MCP client" })
  await waitFor(() => expect(stepText()).toBe("Run this in a terminal."))
  expect(setupText()).not.toContain("X-API-Key")

  pickClient("T3 Code")
  expect(stepText()).toBe("Add this to ~/.t3/userdata/settings.json. Needs T3 Code 0.1.14 or later.")
  expect(setupText()).not.toContain("QUI_API_KEY")

  expect(screen.getByText("For another client, use Streamable HTTP with the address above.")).toBeTruthy()
})

it("keeps Allow deletes off and disabled while the MCP endpoint is off", async () => {
  renderMcpTab()

  const deletes = await screen.findByRole("switch", { name: "Allow deletes" })
  expect(deletes.getAttribute("aria-checked")).toBe("false")
  expect(deletes.hasAttribute("disabled")).toBe(true)
  expect(screen.getByText("Available once the MCP endpoint is on.")).toBeTruthy()
})

it("sends only the setting that the switch changes", async () => {
  const { writes } = renderMcpTab("builtin", true, false)

  const deletes = await screen.findByRole("switch", { name: "Allow deletes" })
  expect(screen.getByText("An MCP client can delete nothing.")).toBeTruthy()
  fireEvent.click(deletes)
  await waitFor(() => expect(deletes.getAttribute("aria-checked")).toBe("true"))
  expect(screen.getByText("An MCP client can delete torrents, their files and other saved data, as far as its API key allows.")).toBeTruthy()

  const endpoint = screen.getByRole("switch", { name: "MCP endpoint" })
  expect(endpoint.hasAttribute("disabled")).toBe(false)
  fireEvent.click(endpoint)
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(writes).toEqual([{ allowDeletes: true }, { enabled: false }])
})

it("flips the switch before the server answers, and flips it back with an error when the save fails", async () => {
  const toastError = vi.spyOn(toast, "error")
  renderMcpTab("builtin", false, false)
  let fail = () => {}
  const failed = new Promise<void>((resolve) => {
    fail = resolve
  })
  server.use(http.put("*/api/mcp-settings", async () => {
    await failed
    return HttpResponse.json({ error: "database is locked" }, { status: 500 })
  }))

  const endpoint = await screen.findByRole("switch", { name: "MCP endpoint" })
  fireEvent.click(endpoint)

  await waitFor(() => expect(endpoint.getAttribute("aria-checked")).toBe("true"))
  expect(endpoint.hasAttribute("disabled")).toBe(false)
  fail()
  await waitFor(() => expect(endpoint.getAttribute("aria-checked")).toBe("false"))
  expect(toastError).toHaveBeenCalledWith("database is locked")
})
