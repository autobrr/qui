/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { clearBootCache, saveCachedInstances } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import type { InstanceResponse } from "@/types"

const mocks = vi.hoisted(() => ({
  getInstances: vi.fn(),
  location: { pathname: "/dashboard" },
  navigate: () => {},
  search: {},
  unifiedFilter: [[], () => {}] as const,
  crossSeedState: { state: {} },
}))

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, params, children, ...props }: { to: string; params?: Record<string, string>; children: ReactNode }) => (
    <a href={to.replace("$instanceId", params?.instanceId ?? "")} {...props}>{children}</a>
  ),
  useLocation: () => mocks.location,
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
}))
vi.mock("@/lib/api", () => ({ api: { getInstances: mocks.getInstances } }))
vi.mock("@/hooks/usePersistedUnifiedInstanceFilter", () => ({ usePersistedUnifiedInstanceFilter: () => mocks.unifiedFilter }))
vi.mock("@/hooks/useCrossSeedInstanceState", () => ({ useCrossSeedInstanceState: () => mocks.crossSeedState }))

import { MobileClientsTab } from "./MobileClientsTab"

function instance(id: number, name: string, isActive: boolean): InstanceResponse {
  return { id, name, isActive, connected: true } as InstanceResponse
}

function renderTab(instances: InstanceResponse[]) {
  mocks.getInstances.mockResolvedValue(instances)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MobileClientsTab />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  clearBootCache()
  setSignedInHint(false)
})

describe("MobileClientsTab", () => {
  it("opens the only enabled instance directly, with no menu", async () => {
    const { container } = renderTab([instance(1, "main", true), instance(2, "spare", false)])

    const tab = await screen.findByRole("link", { name: /Clients/ })
    expect(tab.getAttribute("href")).toBe("/instances/1")
    expect(container.querySelector("[aria-haspopup]")).toBeNull()
  })

  it("shows the instances of the last visit while the first request is on its way", () => {
    setSignedInHint(true)
    saveCachedInstances([instance(1, "main", true)])
    mocks.getInstances.mockReturnValue(new Promise(() => {}))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={client}>
        <MobileClientsTab />
      </QueryClientProvider>
    )

    expect(screen.getByRole("link", { name: /Clients/ }).getAttribute("href")).toBe("/instances/1")
  })

  it("names the tab Clients, with no loading text, before the first instances are in", () => {
    mocks.getInstances.mockReturnValue(new Promise(() => {}))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={client}>
        <MobileClientsTab />
      </QueryClientProvider>
    )

    expect(screen.getByRole("button", { name: "Clients" }).hasAttribute("disabled")).toBe(true)
    expect(screen.queryByText("Loading...")).toBeNull()
  })

  it("opens a menu when more than one instance is enabled", async () => {
    renderTab([instance(1, "main", true), instance(2, "spare", true)])

    await waitFor(() => expect(screen.getByRole("button", { name: /Clients/ }).getAttribute("aria-haspopup")).toBe("menu"))
    expect(screen.queryByRole("link")).toBeNull()
  })
})
