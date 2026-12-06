/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { SHORTCUT_HIDDEN_KEY } from "@/components/support/reminder"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useInstanceLayout } from "@/hooks/useInstanceLayout"
import "@/i18n"
import { clearBootCache, saveCachedInstances, saveCachedSupporter } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
import { adoptBootShell } from "@/lib/loading-handoff"
import { loadingClock } from "@/test/loadingClock"
import type { InstanceResponse } from "@/types"

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}))

import { AppShellSkeleton } from "./AppShellSkeleton"

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
  clearBootCache()
  setSignedInHint(false)
})

it("takes the place of the boot shell and goes on with its wait", () => {
  const clock = loadingClock()
  clock.after(450)
  const bootShell = document.createElement("div")
  document.body.append(bootShell)
  Object.assign(bootShell, { getAnimations: () => [{ startTime: clock.startedAt }] })
  adoptBootShell(bootShell)
  clock.after(480)

  const { container } = render(<TooltipProvider><AppShellSkeleton /></TooltipProvider>)

  expect(bootShell.isConnected).toBe(false)
  expect(container.querySelector<HTMLElement>("[inert]")?.style.getPropertyValue("--loading-age")).toBe("480ms")
})

const copyright = `${new Date().getFullYear()} autobrr`

it.each([
  { name: "the sidebar", saved: undefined, footer: true },
  { name: "no sidebar", saved: "qui-sidebar-hidden", footer: false },
])("shows the footer text of the sidebar only when the last visit showed $name", ({ saved, footer }) => {
  if (saved) localStorage.setItem(saved, "true")

  render(<TooltipProvider><AppShellSkeleton /></TooltipProvider>)

  expect(screen.queryByText(copyright) !== null).toBe(footer)
  expect(screen.queryByText(/^Version /) !== null).toBe(footer)
})

function instance(id: number, name: string, isActive: boolean): InstanceResponse {
  return { id, name, isActive, connected: true } as InstanceResponse
}

const one = [instance(1, "main", true), instance(2, "spare", false)]
const two = [instance(1, "main", true), instance(2, "spare", true)]

it.each([
  { name: "no saved instances", saved: undefined, pathname: "/dashboard", main: 0, spare: 0, unified: 0 },
  { name: "one enabled instance", saved: one, pathname: "/dashboard", main: 1, spare: 0, unified: 0 },
  { name: "two enabled instances", saved: two, pathname: "/dashboard", main: 1, spare: 1, unified: 1 },
  { name: "the page of the second instance", saved: two, pathname: "/instances/2", main: 1, spare: 2, unified: 1 },
  { name: "the page of all instances", saved: two, pathname: "/instances", main: 1, spare: 1, unified: 2 },
])("names the instances of the last visit in the sidebar and the Clients tab: $name", ({ saved, pathname, main, spare, unified }) => {
  if (saved) {
    setSignedInHint(true)
    saveCachedInstances(saved)
  }

  render(<TooltipProvider><AppShellSkeleton pathname={pathname} /></TooltipProvider>)

  expect(screen.queryAllByText("main")).toHaveLength(main)
  expect(screen.queryAllByText("spare")).toHaveLength(spare)
  expect(screen.queryAllByText("Unified")).toHaveLength(unified)
})

it("names the Clients tab before the first instances are in", () => {
  render(<TooltipProvider><AppShellSkeleton pathname="/dashboard" /></TooltipProvider>)

  expect(screen.queryAllByText("Clients")).toHaveLength(1)
})

function InstancePage({ instanceId }: { instanceId: number }) {
  useInstanceLayout(instanceId, true)
  return null
}

it.each([
  { name: "a page of the app", page: null, toolbar: false },
  { name: "the page of an instance", page: <InstancePage instanceId={1} />, toolbar: true },
])("shows the search box of the torrent list in place of the search of the app only for $name", ({ page, toolbar }) => {
  setSignedInHint(true)
  saveCachedInstances(two)

  render(<TooltipProvider><AppShellSkeleton pathname="/instances/1">{page}</AppShellSkeleton></TooltipProvider>)

  expect(screen.queryByPlaceholderText("Search name, category, tag…") !== null).toBe(toolbar)
  expect(screen.queryByText("Search pages, settings and torrents...") === null).toBe(toolbar)
})

it.each([
  { name: "showed the support button", saved: undefined, badges: 1 },
  { name: "had hidden the support button", saved: "true", badges: 0 },
])("shows the badge of a supporter only when the last visit $name", ({ saved, badges }) => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 1280px)", media: query, addEventListener: () => {}, removeEventListener: () => {} }))
  setSignedInHint(true)
  saveCachedSupporter(true)
  if (saved) localStorage.setItem(SHORTCUT_HIDDEN_KEY, saved)

  render(<TooltipProvider><AppShellSkeleton /></TooltipProvider>)

  expect(screen.queryAllByText("Supporter")).toHaveLength(badges)
})
