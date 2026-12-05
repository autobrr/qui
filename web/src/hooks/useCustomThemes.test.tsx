/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const bootDefer = vi.hoisted(() => ({ ready: false }))
const themeMock = vi.hoisted(() => ({
  setTheme: vi.fn(() => Promise.resolve()),
  getAppliedCustomThemeCss: vi.fn<() => string | null>(() => null),
}))

vi.mock("@/lib/boot-defer", () => ({
  useBootDeferred: () => bootDefer.ready,
}))

vi.mock("@/utils/theme", () => ({
  setTheme: themeMock.setTheme,
  getAppliedCustomThemeCss: themeMock.getAppliedCustomThemeCss,
}))

import { useCustomThemes } from "@/hooks/useCustomThemes"
import { useHasPremiumAccess, usePremiumAccess } from "@/hooks/useLicense"
import { server } from "@/test/msw/server"

const OCEAN_CSS = `/* @name: Ocean
 * @description: Custom ocean theme
 */

:root {
  --background: oklch(0.98 0 0);
  --primary: oklch(0.5 0.1 240);
}

.dark {
  --background: oklch(0.15 0 0);
  --primary: oklch(0.7 0.1 240);
}
`

let queryClient: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

beforeEach(() => {
  bootDefer.ready = false
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  localStorage.clear()
  themeMock.setTheme.mockClear()
  themeMock.getAppliedCustomThemeCss.mockReturnValue(null)
})

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("deferred license and custom themes", () => {
  it("reports loading and keeps a saved custom theme until boot deferral resolves for a licensed user", async () => {
    localStorage.setItem("color-theme", "custom:ocean")
    server.use(
      http.get("*/api/license/licensed", () => HttpResponse.json({ hasPremiumAccess: true, isSupporter: false })),
      http.get("*/api/themes/custom", () => HttpResponse.json({
        directory: "/themes",
        themes: [{ id: "ocean", filename: "ocean.css", css: OCEAN_CSS }],
      }))
    )

    const { result, rerender } = renderHook(() => ({
      premium: usePremiumAccess(),
      access: useHasPremiumAccess(),
      custom: useCustomThemes(),
    }), { wrapper })

    expect(result.current.premium.isLoading).toBe(true)
    expect(result.current.access.isLoading).toBe(true)
    expect(themeMock.setTheme).not.toHaveBeenCalled()

    bootDefer.ready = true
    rerender()

    await waitFor(() => {
      expect(result.current.access.isLoading).toBe(false)
      expect(result.current.access.hasPremiumAccess).toBe(true)
      expect(result.current.custom.customThemes).toHaveLength(1)
    })

    expect(themeMock.setTheme).toHaveBeenCalledWith("custom:ocean", undefined, undefined, true)
    expect(themeMock.setTheme).not.toHaveBeenCalledWith("minimal")
  })

  it("downgrades a saved custom theme after boot deferral resolves without premium access", async () => {
    localStorage.setItem("color-theme", "custom:ocean")
    server.use(
      http.get("*/api/license/licensed", () => HttpResponse.json({ hasPremiumAccess: false, isSupporter: false }))
    )

    const { result, rerender } = renderHook(() => ({
      access: useHasPremiumAccess(),
      custom: useCustomThemes(),
    }), { wrapper })

    expect(result.current.access.isLoading).toBe(true)
    expect(themeMock.setTheme).not.toHaveBeenCalled()

    bootDefer.ready = true
    rerender()

    await waitFor(() => {
      expect(result.current.access.isLoading).toBe(false)
      expect(themeMock.setTheme).toHaveBeenCalledWith("minimal")
    })
  })
})
