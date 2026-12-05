/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const translation = vi.hoisted(() => ({ t: (key: string) => key }))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => translation,
}))
vi.mock("@/components/transfers/TransfersTab", () => ({ TransfersTab: () => <div data-testid="section-transfers" /> }))
vi.mock("@/components/shares/SharesTab", () => ({ SharesTab: () => <div data-testid="section-shares" /> }))
vi.mock("@/hooks/useTransferQueue", () => ({ useRunningTransfers: () => 2, useRunningShares: () => 0 }))

import { TooltipProvider } from "@/components/ui/tooltip"
import { _resetClientSettingsForTests, readRaw, seedAndMarkReady } from "@/lib/client-settings"
import { stubPhone } from "@/test/stubPhone"
import { TRANSFERS_TABS } from "@/components/transfers/tabs"
import { TransfersPage } from "./Transfers"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Transfers sections", () => {
  it.each(TRANSFERS_TABS)("renders only the %s section when it is active", (tab) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <TransfersPage activeTab={tab} onTabChange={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(screen.getByTestId(`section-${tab}`)).toBeTruthy()
    for (const other of TRANSFERS_TABS) {
      if (other !== tab) expect(screen.queryByTestId(`section-${other}`)).toBeNull()
    }
    expect(screen.getAllByText("tabs.running").length).toBeGreaterThan(0)
  })
})

describe("Transfers header", () => {
  it("turns incognito mode on from the page header once the saved settings have loaded", () => {
    _resetClientSettingsForTests()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <TransfersPage activeTab="transfers" onTabChange={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(screen.getByRole("button", { name: "incognito.turnOn" }).hasAttribute("disabled")).toBe(true)
    act(() => seedAndMarkReady({}))

    fireEvent.click(screen.getByRole("button", { name: "incognito.turnOn" }))
    expect(readRaw("qui-incognito-mode")).toBe("true")
    expect(screen.getByRole("button", { name: "incognito.turnOff" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "incognito.turnOff" }))
  })

  it("leaves the eye out of the header on a phone", () => {
    stubPhone("upright")
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <TransfersPage activeTab="transfers" onTabChange={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(screen.getByTestId("section-transfers")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "incognito.turnOn" })).toBeNull()
  })
})
