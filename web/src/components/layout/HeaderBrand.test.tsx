/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { type DockedSidebar, HeaderBrand } from "@/components/layout/HeaderBrand"
import { TooltipProvider } from "@/components/ui/tooltip"
import { BELOW_LG_QUERY } from "@/hooks/useMediaQuery"
import "@/i18n"
import { useKonamiEggOn } from "@/lib/konami-egg"
import { server } from "@/test/msw/server"
import type { LatestRelease } from "@/types"

const themeState = vi.hoisted(() => ({ theme: "minimal" }))

vi.mock("@/hooks/useTheme", () => ({ useTheme: () => themeState }))

const running = { tag_name: "v1.38.0", html_url: "https://example.invalid/releases/v1.38.0", published_at: "2026-12-01T10:00:00Z", body: "Running notes" }
const newer = { tag_name: "v1.39.0", html_url: "https://example.invalid/releases/v1.39.0", published_at: "2026-12-02T10:00:00Z", body: "Newer notes" }

const FULL: DockedSidebar = { mode: "full" }
const ICONS: DockedSidebar = { mode: "icons" }
const HIDDEN: DockedSidebar = { mode: "hidden", flyoutOpen: false, onOpen: () => {} }

let prompt: boolean

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

beforeEach(() => {
  prompt = false
  stubScreen("wide")
  server.use(
    http.get("*/api/system-notices", () => HttpResponse.json([])),
    http.get("*/api/version/whats-new", () => HttpResponse.json({ ...running, prompt }))
  )
})

function stubScreen(width: "wide" | "narrow") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: width === "narrow" && query === BELOW_LG_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

function renderBrand(sidebar: DockedSidebar, update: LatestRelease | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["latest-version"], update)
  client.setQueryData(["whats-new"], { ...running, prompt })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <HeaderBrand sidebar={sidebar}>
          <span>beside the logo</span>
        </HeaderBrand>
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function infoMark(button: HTMLElement) {
  return button.querySelector("span.bg-info")
}

it.each([
  { shows: "nothing", width: "wide", sidebar: FULL, logo: false, button: false },
  { shows: "the logo", width: "wide", sidebar: ICONS, logo: true, button: false },
  { shows: "the logo and the Show sidebar button", width: "wide", sidebar: HIDDEN, logo: true, button: true },
  { shows: "the logo", width: "narrow", sidebar: FULL, logo: true, button: false },
  { shows: "the logo", width: "narrow", sidebar: HIDDEN, logo: true, button: false },
] as const)("shows $shows on a $width screen when the sidebar setting is $sidebar.mode", ({ width, sidebar, logo, button }) => {
  stubScreen(width)
  renderBrand(sidebar)

  expect(screen.queryByTestId("header-logo") !== null).toBe(logo)
  expect(screen.queryByText("beside the logo") !== null).toBe(logo)
  expect(screen.queryByRole("button", { name: "Show sidebar" }) !== null).toBe(button)
})

it("marks the sidebar button and names What's new in its tooltip while the prompt waits", async () => {
  prompt = true
  renderBrand(HIDDEN)

  const button = await screen.findByRole("button", { name: "Show sidebar, What's new" })
  expect(infoMark(button)).toBeTruthy()

  fireEvent.pointerEnter(button, { pointerType: "mouse" })
  fireEvent.pointerMove(button, { pointerType: "mouse" })
  await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("Show sidebarWhat's new"))
})

it("leaves the sidebar button unmarked once the prompt was dismissed", () => {
  renderBrand(HIDDEN)

  const button = screen.getByRole("button", { name: "Show sidebar" })
  expect(infoMark(button)).toBeNull()
})

it("marks the update in place of What's new when an update is available", async () => {
  prompt = true
  renderBrand(HIDDEN, newer)

  const button = await screen.findByRole("button", { name: "Show sidebar, Update Available" })
  expect(infoMark(button)).toBeNull()
  expect(button.querySelector("span.bg-success")).toBeTruthy()
})

let lastClickAt = 0

function clickLogo(times: number, gapMs: number) {
  lastClickAt += 10_000
  for (let click = 0; click < times; click += 1) {
    lastClickAt += gapMs
    const event = new MouseEvent("click", { bubbles: true })
    Object.defineProperty(event, "timeStamp", { value: lastClickAt })
    fireEvent(screen.getByTestId("header-logo"), event)
  }
}

it.each([
  { outcome: "turns the Konami egg on", clicks: "seven quick clicks", gapMs: 100, on: true },
  { outcome: "leaves the Konami egg off", clicks: "seven slow clicks", gapMs: 700, on: false },
])("$outcome after $clicks on the logo", ({ gapMs, on }) => {
  const egg = renderHook(() => useKonamiEggOn())
  renderBrand(ICONS)

  clickLogo(7, gapMs)

  expect(egg.result.current).toBe(on)
})
