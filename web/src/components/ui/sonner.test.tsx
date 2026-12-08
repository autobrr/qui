/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { aboveBottomBar, Toaster } from "@/components/ui/sonner"
import { registerCustomThemes } from "@/config/themes"
import { setTheme } from "@/utils/theme"
import { act, render, screen } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

function stubOperatingSystemMode(mode: "light" | "dark") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === `(prefers-color-scheme: ${mode})`,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }))
}

describe("Toaster", () => {
  beforeEach(() => {
    localStorage.clear()
    toast.dismiss()
  })

  afterEach(() => {
    registerCustomThemes([])
  })

  it.each([
    { quiMode: "dark", operatingSystemMode: "light" },
    { quiMode: "light", operatingSystemMode: "dark" },
  ] as const)("draws a toast in the $quiMode mode of qui when the operating system is $operatingSystemMode", async ({ quiMode, operatingSystemMode }) => {
    stubOperatingSystemMode(operatingSystemMode)
    localStorage.setItem("theme", quiMode)
    render(<Toaster />)

    act(() => {
      toast("Torrent added", { description: "Ledger.Lantern.S01E01" })
    })

    const description = await screen.findByText("Ledger.Lantern.S01E01")
    expect(description.closest("[data-sonner-toaster]")?.getAttribute("data-sonner-theme")).toBe(quiMode)
  })

  it.each([
    { look: "light", quiMode: "dark" },
    { look: "dark", quiMode: "light" },
  ] as const)("draws a toast $look in $quiMode mode when the theme of qui has only a $look look", async ({ look, quiMode }) => {
    stubOperatingSystemMode("light")
    registerCustomThemes([{ id: "paper", name: "Paper", isCustom: true, cssVars: { light: {}, dark: {}, onlyLook: look } }])
    localStorage.setItem("color-theme", "paper")
    localStorage.setItem("theme", quiMode)
    render(<Toaster />)

    act(() => {
      toast("Torrent added", { description: "Ledger.Lantern.S01E01" })
    })

    const description = await screen.findByText("Ledger.Lantern.S01E01")
    expect(description.closest("[data-sonner-toaster]")?.getAttribute("data-sonner-theme")).toBe(look)
  })

  it("draws a toast light after a save gives the theme in use only a light look", async () => {
    stubOperatingSystemMode("light")
    registerCustomThemes([{ id: "paper", name: "Paper", isCustom: true, cssVars: { light: {}, dark: {} } }])
    localStorage.setItem("color-theme", "paper")
    localStorage.setItem("theme", "dark")
    render(<Toaster />)

    registerCustomThemes([{ id: "paper", name: "Paper", isCustom: true, cssVars: { light: {}, dark: {}, onlyLook: "light" } }])
    await act(() => setTheme("paper", undefined, undefined, true))
    act(() => {
      toast("Theme saved", { description: "Paper" })
    })

    const description = await screen.findByText("Paper")
    expect(description.closest("[data-sonner-toaster]")?.getAttribute("data-sonner-theme")).toBe("light")
  })

  it("draws a toast for the stack above the bottom bar there, with a gap the height of the bar, and leaves other toasts at the bottom", async () => {
    stubOperatingSystemMode("light")
    render(<><Toaster /><Toaster id={aboveBottomBar} /></>)

    act(() => {
      toast("Planned 3 of 300", { toasterId: aboveBottomBar })
      toast("Torrent added")
    })

    const above = (await screen.findByText("Planned 3 of 300")).closest<HTMLElement>("[data-sonner-toaster]")!
    const other = (await screen.findByText("Torrent added")).closest<HTMLElement>("[data-sonner-toaster]")!
    expect(above).not.toBe(other)
    expect(above.style.getPropertyValue("--mobile-offset-bottom")).toBe("calc(env(safe-area-inset-bottom) + var(--bottom-bars, 4rem) + 1rem)")
    expect(above.style.getPropertyValue("--offset-bottom")).toBe("calc(env(safe-area-inset-bottom) + var(--bottom-bars, 4rem) + 1rem)")
    expect(other.style.getPropertyValue("--mobile-offset-bottom")).toBe("16px")
  })
})
