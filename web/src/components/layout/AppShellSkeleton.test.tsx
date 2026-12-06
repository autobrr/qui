/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { clearBootCache, saveCachedInstances } from "@/lib/boot-cache"
import { setSignedInHint } from "@/lib/boot-prefetch"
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
