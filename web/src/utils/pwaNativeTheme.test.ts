/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { initializePWANativeTheme } from "./pwaNativeTheme"

describe("initializePWANativeTheme", () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.head.innerHTML = ""
    document.documentElement.className = ""
    document.documentElement.removeAttribute("data-theme")
    localStorage.clear()
  })

  it("follows the theme without setting an iOS status bar style", () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0)
      return 1
    })

    document.documentElement.setAttribute("data-theme", "minimal")
    document.documentElement.classList.add("dark")
    initializePWANativeTheme()

    const colorSchemeMeta = document.querySelector("meta[name=\"color-scheme\"]")
    expect(colorSchemeMeta?.getAttribute("content")).toBe("dark")

    document.documentElement.classList.remove("dark")
    window.dispatchEvent(new CustomEvent("themechange"))

    expect(colorSchemeMeta?.getAttribute("content")).toBe("light")
    expect(document.querySelector("meta[name=\"apple-mobile-web-app-status-bar-style\"]")).toBeNull()
  })
})
