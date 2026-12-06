/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { flushBootDefer } from "@/lib/boot-defer"
import { _resetClientSettingsForTests } from "@/lib/client-settings"
import { server } from "@/test/msw/server"

vi.mock("@/hooks/useLicense.ts", () => ({
  useHasPremiumAccess: () => ({ hasPremiumAccess: true, isLoading: false, isError: false }),
}))
vi.mock("@/hooks/useBuiltinThemes", () => ({ useBuiltinThemes: () => ({ data: undefined, isSuccess: true, isError: false }) }))
vi.mock("@/hooks/useTheme", () => ({
  useTheme: () => ({ theme: "minimal", mode: "dark", dark: true, setTheme: vi.fn(), setVariation: vi.fn() }),
}))
vi.mock("@/utils/theme", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/utils/theme")>(),
  setTheme: vi.fn(() => Promise.resolve()),
}))
vi.mock("@/components/themes/ThemeLayoutSettings", () => ({ ThemeLayoutSettings: () => null }))
vi.mock("@/hooks/useThemeTargetHint", () => ({ useThemeTargetHint: () => null }))
vi.mock("react-i18next", () => {
  const translation = { t: (key: string) => key, i18n: { resolvedLanguage: "en", language: "en" } }
  return { useTranslation: () => translation }
})

import { ThemeSelector } from "@/components/themes/ThemeSelector"

const NEW_THEME = { id: "added", filename: "added.css", css: "/* @name: Added Later */\n:root { --background: red; }\n.dark { --background: darkred; }\n" }

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  flushBootDefer()
})

afterEach(cleanup)

describe("ThemeSelector Refresh of the custom themes", () => {
  it("reads the folder again when Refresh is clicked while the first read still runs", async () => {
    let finishFirst = () => {}
    const reads: string[] = []
    server.use(http.get("*/api/themes/custom", async () => {
      reads.push("read")
      if (reads.length === 1) {
        await new Promise<void>((resolve) => { finishFirst = resolve })
        return HttpResponse.json({ directory: "/config/themes", themes: [] })
      }
      return HttpResponse.json({ directory: "/config/themes", themes: [NEW_THEME] })
    }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
    render(<QueryClientProvider client={client}><TooltipProvider><ThemeSelector /></TooltipProvider></QueryClientProvider>)
    const refresh = await screen.findByRole<HTMLButtonElement>("button", { name: "themes.custom.refresh" })
    await vi.waitFor(() => expect(reads).toHaveLength(1))

    fireEvent.click(refresh)
    act(() => finishFirst())

    expect(await screen.findByText("Added Later")).not.toBeNull()
  })
})
