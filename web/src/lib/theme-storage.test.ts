/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it } from "vitest"

import type { Theme } from "@/config/themes"
import {
  cacheAppliedTheme,
  cachedBackground,
  cachedThemeJson,
  storedMode,
  storedThemeId,
  storeMode,
  storeThemeId
} from "@/lib/theme-storage"

const ocean: Theme = {
  id: "custom:ocean",
  name: "Ocean",
  cssVars: { light: { "--background": "teal" }, dark: { "--background": "navy" }, onlyLook: "light" },
}

const dual: Theme = {
  id: "minimal",
  name: "Minimal",
  cssVars: {
    light: { "--background": "oklch(1 0 0)", "--foreground": "oklch(0.1450 0 0)" },
    dark: { "--background": "oklch(0.1450 0 0)", "--foreground": "oklch(0.9850 0 0)" },
  },
}

function seedStoredTheme() {
  storeThemeId("custom:ocean")
  storeMode("light")
  cacheAppliedTheme(ocean)
}

afterEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove("dark")
})

describe("theme storage", () => {
  it("reads back each value that it stores", () => {
    seedStoredTheme()

    expect(storedThemeId()).toBe("custom:ocean")
    expect(storedMode()).toBe("light")
    expect(JSON.parse(cachedThemeJson() ?? "null").id).toBe("custom:ocean")
    expect(cachedBackground()).toBe("teal")
    expect(localStorage.getItem("theme-light-only")).toBe("true")
  })

  it("stores light and dark critical backgrounds separately", () => {
    cacheAppliedTheme(dual)

    const stored = JSON.parse(localStorage.getItem("theme-critical-vars") ?? "null")
    expect(stored.light.background).toBe("oklch(1 0 0)")
    expect(stored.dark.background).toBe("oklch(0.1450 0 0)")
    expect(cachedBackground(false)).toBe("oklch(1 0 0)")
    expect(cachedBackground(true)).toBe("oklch(0.1450 0 0)")
  })

  it("handles legacy unkeyed critical vars safely by brightness", () => {
    localStorage.setItem("theme-critical-vars", JSON.stringify({ background: "oklch(1 0 0)", bgHex: "#ffffff" }))
    expect(cachedBackground(false)).toBe("oklch(1 0 0)")
    expect(cachedBackground(true)).toBe("")

    localStorage.setItem("theme-critical-vars", JSON.stringify({ background: "oklch(0.1450 0 0)", bgHex: "#0a0a0a" }))
    expect(cachedBackground(true)).toBe("oklch(0.1450 0 0)")
    expect(cachedBackground(false)).toBe("")

    localStorage.setItem("theme-critical-vars", JSON.stringify({ background: "teal" }))
    expect(cachedBackground(true)).toBe("teal")
    expect(cachedBackground(false)).toBe("teal")
  })
})
