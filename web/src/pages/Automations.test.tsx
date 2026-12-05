/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { server } from "@/test/msw/server"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { afterEach, describe, expect, it, vi } from "vitest"

const translation = vi.hoisted(() => ({ t: (key: string) => key }))
interface InstanceStub {
  id: number
  isActive: boolean
  reannounceSettings: { enabled: boolean }
  capabilities: { read: boolean }
}

const instances = vi.hoisted(() => ({ instances: new Array<InstanceStub>() }))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => translation,
}))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => instances }))
vi.mock("@/components/instances/preferences/WorkflowsOverview", () => ({ WorkflowsOverview: () => <div data-testid="section-workflows" /> }))
vi.mock("@/components/instances/preferences/ReannounceOverview", () => ({ ReannounceOverview: () => <div data-testid="section-reannounce" /> }))
vi.mock("@/components/instances/preferences/OrphanScanOverview", () => ({ OrphanScanOverview: () => <div data-testid="section-orphan-scan" /> }))
vi.mock("@/components/instances/preferences/ReannounceSettingsDialog", () => ({ ReannounceSettingsDialog: () => null }))
vi.mock("@/components/instances/preferences/OrphanScanSettingsDialog", () => ({ OrphanScanSettingsDialog: () => null }))

import { TooltipProvider } from "@/components/ui/tooltip"
import { AUTOMATIONS_TABS } from "@/components/automations/tabs"
import { Automations } from "./Automations"

afterEach(() => {
  cleanup()
  instances.instances = []
})

describe("Automations sections", () => {
  it.each(AUTOMATIONS_TABS)("renders only the %s section when it is active", (tab) => {
    render(<QueryClientProvider client={new QueryClient()}><TooltipProvider><Automations activeTab={tab} onTabChange={() => {}} /></TooltipProvider></QueryClientProvider>)

    expect(screen.getByTestId(`section-${tab}`)).toBeTruthy()
    for (const other of AUTOMATIONS_TABS) {
      if (other !== tab) expect(screen.queryByTestId(`section-${other}`)).toBeNull()
    }
  })
})

describe("Automations section intent", () => {
  it.each([
    ["tabs.workflows", [["automation-activity", 1], ["automation-activity", 2], ["automations", "global"], ["automations", 1], ["automations", 2]]],
    ["tabs.reannounce", [["instance-reannounce-activity", 1]]],
  ])("loads the data of %s for the active instances when the pointer reaches it", (label, keys) => {
    server.use(http.get("*/api/*", () => HttpResponse.json([])))
    instances.instances = [
      { id: 1, isActive: true, reannounceSettings: { enabled: true }, capabilities: { read: true } },
      { id: 2, isActive: true, reannounceSettings: { enabled: false }, capabilities: { read: false } },
      { id: 3, isActive: false, reannounceSettings: { enabled: true }, capabilities: { read: true } },
    ]
    const prefixes = new Set(keys.map(key => key[0]))
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const sectionKeys = () => queryClient.getQueryCache().getAll()
      .filter(query => prefixes.has(String(query.queryKey[0])) && query.state.fetchStatus === "fetching")
      .map(query => JSON.stringify(query.queryKey))
      .sort()
    render(<QueryClientProvider client={queryClient}><TooltipProvider><Automations activeTab="workflows" onTabChange={() => {}} /></TooltipProvider></QueryClientProvider>)
    const expected = keys.map(key => JSON.stringify(key)).sort()
    expect(sectionKeys()).not.toEqual(expected)

    fireEvent.pointerEnter(screen.getByRole("button", { name: new RegExp(`^${label}`) }))

    expect(sectionKeys()).toEqual(expected)
  })
})
