/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { MOBILE_QUERY, NARROW_PHONE_QUERY, SIDEWAYS_PHONE_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { act, cleanup, render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Page } from "./Page"
import { useSetPageHeaderSlot } from "./page-header-slot"
import { PageHeaderSlotProvider } from "./PageHeaderSlotProvider"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

type Viewport = "desktop" | "narrow-tablet" | "phone" | "sideways"

function stubViewport(initial: Viewport) {
  let kind = initial
  const listeners = new Set<() => void>()
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches:
      (kind === "narrow-tablet" && query === MOBILE_QUERY) ||
      (kind === "phone" && (query === MOBILE_QUERY || query === NARROW_PHONE_QUERY)) ||
      (kind === "sideways" && query === SIDEWAYS_PHONE_QUERY),
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }))
  return (next: Viewport) => act(() => {
    kind = next
    listeners.forEach((listener) => listener())
  })
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <PageHeaderSlotProvider>
        <ShellFrame>{children}</ShellFrame>
      </PageHeaderSlotProvider>
    </TooltipProvider>
  )
}

function ShellFrame({ children }: { children: ReactNode }) {
  const setSlot = useSetPageHeaderSlot()
  return (
    <>
      <header data-testid="app-header">
        <div ref={setSlot} data-testid="header-slot" />
      </header>
      <main data-testid="page-main">{children}</main>
    </>
  )
}

describe("Page sticky header docking", () => {
  it("docks title, badge, description, and controls into the top header on desktop and keeps toolbar in main", () => {
    stubViewport("desktop")
    render(
      <Shell>
        <Page
          title="Statistics"
          badge={<span>Beta</span>}
          description="Recording since Dec 1, 2026"
          toolbar={<button type="button">7 days</button>}
          controls={<button type="button">Action</button>}
        >
          <p>Body content</p>
        </Page>
      </Shell>
    )

    const headerSlot = screen.getByTestId("header-slot")
    const main = screen.getByTestId("page-main")

    expect(within(headerSlot).getByRole("heading", { level: 1, name: "Statistics" })).toBeTruthy()
    expect(within(headerSlot).getByText("Beta")).toBeTruthy()
    expect(within(headerSlot).getByText("Recording since Dec 1, 2026")).toBeTruthy()
    expect(within(headerSlot).getByRole("button", { name: "Action" })).toBeTruthy()
    expect(within(headerSlot).queryByRole("button", { name: "7 days" })).toBeNull()

    expect(within(main).queryByRole("heading", { level: 1 })).toBeNull()
    expect(within(main).getByRole("button", { name: "7 days" })).toBeTruthy()
    expect(within(main).getByText("Body content")).toBeTruthy()
  })

  it.each(["phone", "sideways"] as const)("renders header, toolbar, and controls inline on %s viewports", (viewport) => {
    stubViewport(viewport)
    render(
      <Shell>
        <Page
          title="Dashboard"
          description="Overview"
          toolbar={<button type="button">Filter</button>}
          controls={<button type="button">Add</button>}
        >
          <p>Body content</p>
        </Page>
      </Shell>
    )

    const headerSlot = screen.getByTestId("header-slot")
    const main = screen.getByTestId("page-main")

    expect(headerSlot.textContent).toBe("")
    expect(within(main).getByRole("heading", { level: 1, name: "Dashboard" })).toBeTruthy()
    expect(within(main).getByText("Overview")).toBeTruthy()
    expect(within(main).getByRole("button", { name: "Filter" })).toBeTruthy()
    expect(within(main).getByRole("button", { name: "Add" })).toBeTruthy()
  })

  it("shows the inline incognito toggle between 640px and 767px on every page, and only on phones when phoneIncognito is set", () => {
    _resetClientSettingsForTests()
    seedAndMarkReady({})
    const setViewport = stubViewport("narrow-tablet")
    const { rerender } = render(
      <Shell>
        <Page title="Settings" description="Preferences">
          <p>Body</p>
        </Page>
      </Shell>
    )

    expect(within(screen.getByTestId("page-main")).getByRole("button", { name: "Turn on incognito mode" })).toBeTruthy()

    setViewport("phone")
    expect(within(screen.getByTestId("page-main")).queryByRole("button", { name: /incognito mode/i })).toBeNull()

    rerender(
      <Shell>
        <Page title="Dashboard" description="Overview" phoneIncognito>
          <p>Body</p>
        </Page>
      </Shell>
    )
    expect(within(screen.getByTestId("page-main")).getByRole("button", { name: "Turn on incognito mode" })).toBeTruthy()
  })

  it("moves the header smoothly when resizing between desktop and phone", () => {
    const setViewport = stubViewport("desktop")
    render(
      <Shell>
        <Page title="Settings" description="Preferences">
          <p>Body</p>
        </Page>
      </Shell>
    )

    expect(within(screen.getByTestId("header-slot")).getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy()
    expect(within(screen.getByTestId("page-main")).queryByRole("heading", { level: 1 })).toBeNull()

    setViewport("phone")

    expect(screen.getByTestId("header-slot").textContent).toBe("")
    expect(within(screen.getByTestId("page-main")).getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy()
  })

  it("replaces and clears the docked header when switching or unmounting pages", () => {
    stubViewport("desktop")
    const { rerender } = render(
      <Shell>
        <Page title="Dashboard" description="Overview">
          <p>First</p>
        </Page>
      </Shell>
    )

    const headerSlot = screen.getByTestId("header-slot")
    expect(within(headerSlot).getByRole("heading", { level: 1, name: "Dashboard" })).toBeTruthy()

    rerender(
      <Shell>
        <Page title="Backups" description="Manage backups">
          <p>Second</p>
        </Page>
      </Shell>
    )

    expect(within(headerSlot).queryByRole("heading", { name: "Dashboard" })).toBeNull()
    expect(within(headerSlot).getByRole("heading", { level: 1, name: "Backups" })).toBeTruthy()

    rerender(<Shell><p>No page</p></Shell>)
    expect(headerSlot.textContent).toBe("")
  })

  it("renders inline when used standalone without a header slot provider", () => {
    stubViewport("desktop")
    render(
      <TooltipProvider>
        <Page title="Standalone" description="Direct render" controls={<button type="button">Action</button>}>
          <p>Body</p>
        </Page>
      </TooltipProvider>
    )

    expect(screen.getByRole("heading", { level: 1, name: "Standalone" })).toBeTruthy()
    expect(screen.getByText("Direct render")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Action" })).toBeTruthy()
  })

  it("keeps the header inline when a back action is present", () => {
    stubViewport("desktop")
    render(
      <Shell>
        <Page title="Section" back={{ label: "Settings", onClick: () => {} }}>
          <p>Body</p>
        </Page>
      </Shell>
    )

    expect(screen.getByTestId("header-slot").textContent).toBe("")
    expect(within(screen.getByTestId("page-main")).getByRole("button", { name: "Settings" })).toBeTruthy()
    expect(within(screen.getByTestId("page-main")).getByRole("heading", { level: 1, name: "Section" })).toBeTruthy()
  })
})
