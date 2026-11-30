/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Toaster } from "@/components/ui/sonner"
import { act, render, screen } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, describe, expect, it, vi } from "vitest"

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
})
