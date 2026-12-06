/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { endCustomThemePreview, previewCustomTheme } from "@/lib/custom-theme-preview"
import { getAppliedCustomThemeCss, initializeTheme, setTheme, setThemeMode } from "./theme"
import { parseCachedTheme, registerBuiltinThemes, registerCustomThemes } from "@/config/themes"
import { getStoredVariation } from "@/hooks/usePersistedThemeVariation"
import { themeLook } from "./themeLook"
import { readFileSync } from "node:fs"
import path from "node:path"

vi.mock("./fontLoader", () => ({ loadThemeFonts: vi.fn() }))

const cssVars = {
  light: { "--background": "white", "--primary": "red" },
  dark: { "--background": "black", "--primary": "darkred" },
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })))
  registerBuiltinThemes([
    { id: "minimal", name: "Minimal", cssVars },
    { id: "locked-premium", name: "Locked", isPremium: true, locked: true, cssVars: { light: {}, dark: {} } },
  ])
})

afterEach(async () => {
  await endCustomThemePreview()
  registerCustomThemes([])
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("setTheme locked fallback", () => {
  it("applies the default without persisting or syncing the downgrade", async () => {
    localStorage.setItem("color-theme", "locked-premium")

    const events: Array<{ themeId: string; isSystemChange: boolean }> = []
    const listener = (event: Event) => {
      const { theme, isSystemChange } = (event as CustomEvent).detail
      events.push({ themeId: theme.id, isSystemChange })
    }
    window.addEventListener("themechange", listener)
    await setTheme("locked-premium")
    window.removeEventListener("themechange", listener)

    expect(document.documentElement.getAttribute("data-theme")).toBe("minimal")
    expect(localStorage.getItem("color-theme")).toBe("locked-premium")
    expect(events).toEqual([{ themeId: "minimal", isSystemChange: true }])
  })

  it("dispatches system-driven applications as system changes", async () => {
    const events: boolean[] = []
    const listener = (event: Event) => {
      events.push((event as CustomEvent).detail.isSystemChange)
    }
    window.addEventListener("themechange", listener)
    await setTheme("minimal", undefined, undefined, true)
    window.removeEventListener("themechange", listener)

    expect(events).toEqual([true])
  })

  it("keeps a requested variation while the selected theme is locked", async () => {
    await setTheme("locked-premium", "dark", "purple", true)

    expect(getStoredVariation("locked-premium")).toBe("purple")
  })

  it("keeps the stored selection through a mode toggle on the fallback", async () => {
    localStorage.setItem("color-theme", "locked-premium")

    const events: Array<{ themeId: string; isSystemChange: boolean }> = []
    const listener = (event: Event) => {
      const { theme, isSystemChange } = (event as CustomEvent).detail
      events.push({ themeId: theme.id, isSystemChange })
    }
    window.addEventListener("themechange", listener)
    await setThemeMode("dark")
    window.removeEventListener("themechange", listener)

    expect(localStorage.getItem("color-theme")).toBe("locked-premium")
    expect(events).toEqual([{ themeId: "minimal", isSystemChange: false }])
  })
})

describe("boot cache for custom themes", () => {
  it("caches an applied custom theme with its raw CSS so a refresh can repaint it", async () => {
    registerCustomThemes([{
      id: "custom:ocean",
      name: "Ocean",
      isCustom: true,
      rawCss: ":root { --background: navy; }",
      cssVars,
    }])

    await setTheme("custom:ocean")

    const cached = parseCachedTheme(localStorage.getItem("theme-cache"))
    expect(cached?.id).toBe("custom:ocean")
    expect(cached?.isCustom).toBe(true)
    expect(cached?.rawCss).toBe(":root { --background: navy; }")
  })
})

const customTheme = {
  id: "custom:ocean",
  name: "Ocean",
  isPremium: true,
  isCustom: true,
  rawCss: ":root { --background: teal; } .dark { --background: navy; }",
  cssVars: { light: { "--background": "teal" }, dark: { "--background": "navy" } },
}

function bootCaches() {
  return ["color-theme", "theme", "theme-cache", "theme-critical-vars", "theme-light-only", "theme-dark-only"].map(key => localStorage.getItem(key))
}

function customStyle(): string | null {
  return document.getElementById("custom-theme-style")?.textContent ?? null
}

describe("custom theme preview", () => {
  it("shows the css without a write to the stored theme or the boot caches", async () => {
    await setTheme("minimal")
    const before = bootCaches()
    const events: unknown[] = []
    const listener = (event: Event) => events.push(event)
    window.addEventListener("themechange", listener)

    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")

    window.removeEventListener("themechange", listener)
    expect(customStyle()).toContain("--background: red")
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("")
    expect(document.documentElement.style.backgroundColor).toBe("")
    expect(bootCaches()).toEqual(before)
    expect(events).toEqual([])
  })

  it("ends by painting the active theme again", async () => {
    registerCustomThemes([customTheme])
    await setTheme("custom:ocean")
    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")

    await endCustomThemePreview()

    expect(customStyle()).toBe(customTheme.rawCss)
    expect(document.documentElement.getAttribute("data-theme")).toBe("custom:ocean")
  })

  it("ends on a built-in theme without the preview style", async () => {
    await setTheme("minimal")
    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")

    await endCustomThemePreview()

    expect(customStyle()).toBeNull()
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("red")
  })

  it("stays on the page through a mode change and a theme change", async () => {
    const draft = ":root { --background: red; } .dark { --background: maroon; }"
    registerCustomThemes([customTheme])
    await setTheme("minimal", "light")
    previewCustomTheme(draft)

    await setThemeMode("dark")
    expect(customStyle()).toBe(draft)
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("")

    await setTheme("custom:ocean")
    expect(customStyle()).toBe(draft)

    await endCustomThemePreview()
    expect(customStyle()).toBe(customTheme.rawCss)
  })

  it("reports the css of the applied theme, not the draft", async () => {
    registerCustomThemes([customTheme])
    await setTheme("custom:ocean")

    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")

    expect(getAppliedCustomThemeCss()).toBe(customTheme.rawCss)
  })

  it("leaves the page as it is for css that does not parse as a theme", async () => {
    await setTheme("minimal")

    expect(previewCustomTheme("body { color: red; }")).toEqual({ kind: "missing-root" })

    expect(customStyle()).toBeNull()
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("red")
  })

  it("keeps css that loads an outside file off the page, and keeps the last good preview", async () => {
    const good = ":root { --background: red; } .dark { --background: maroon; }"
    await setTheme("minimal")
    expect(previewCustomTheme(good)).toBeNull()

    const outside = `${good}
body { background: url(https://example.invalid/a.png); }`
    expect(previewCustomTheme(outside)).toEqual({ kind: "outside-file", line: 2 })

    expect(customStyle()).toBe(good)
  })
})

describe("custom theme preview mode", () => {
  it("shows a light-only theme in light mode and an ordinary theme in the selected mode", async () => {
    await setTheme("minimal", "dark")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(document.documentElement.style.colorScheme).toBe("dark")

    previewCustomTheme("/* @lightOnly: true */ :root { --background: red; } .dark { --background: maroon; }")
    expect(document.documentElement.classList.contains("dark")).toBe(false)
    expect(document.documentElement.style.colorScheme).toBe("light")

    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(document.documentElement.style.colorScheme).toBe("dark")
  })

  it("shows a dark-only theme in dark mode while qui is in light mode", async () => {
    await setTheme("minimal", "light")
    expect(document.documentElement.classList.contains("dark")).toBe(false)

    previewCustomTheme("/* @darkOnly: true */ :root { --background: red; } .dark { --background: maroon; }")
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")
    expect(document.documentElement.classList.contains("dark")).toBe(false)
  })
})

describe("a theme with one look", () => {
  it.each([
    { onlyLook: "light", mode: "dark", dark: false, background: "white" },
    { onlyLook: "dark", mode: "light", dark: true, background: "black" },
  ] as const)("paints a theme with only a $onlyLook look in that look in $mode mode, and keeps the mode for the next theme", async ({ onlyLook, mode, dark, background }) => {
    registerBuiltinThemes([{ id: "minimal", name: "Minimal", cssVars }, { id: "lamp", name: "Lamp", cssVars: { ...cssVars, onlyLook } }])

    await setTheme("lamp", mode)

    expect(document.documentElement.classList.contains("dark")).toBe(dark)
    expect(document.documentElement.style.getPropertyValue("--background")).toBe(background)
    const cached = parseCachedTheme(localStorage.getItem("theme-cache"))
    expect(cached && themeLook(cached, mode === "dark").dark).toBe(dark)

    await setTheme("minimal")

    expect(document.documentElement.classList.contains("dark")).toBe(mode === "dark")
  })
})

const STANDARD_STATUS = {
  light: { "--success": "oklch(0.5270 0.1540 150.0690)", "--warning": "oklch(0.5550 0.1630 48.9980)", "--info": "oklch(0.5460 0.2450 262.8810)" },
  dark: { "--success": "oklch(0.7920 0.2090 151.7110)", "--warning": "oklch(0.8280 0.1890 84.4290)", "--info": "oklch(0.7070 0.1650 254.6240)" },
}

function statusColors() {
  const style = getComputedStyle(document.documentElement)
  return Object.fromEntries(["--success", "--warning", "--info"].map(name => [name, style.getPropertyValue(name).trim()]))
}

describe("status colors", () => {
  beforeEach(() => {
    const style = document.createElement("style")
    style.id = "app-css"
    style.textContent = readFileSync(path.resolve(import.meta.dirname, "../index.css"), "utf8")
    document.head.prepend(style)
  })

  afterEach(() => {
    document.getElementById("app-css")?.remove()
  })

  it("gives a custom theme without status colors the standard ones in light and dark", async () => {
    registerCustomThemes([customTheme])

    await setTheme("custom:ocean", "light")
    expect(statusColors()).toEqual(STANDARD_STATUS.light)

    await setThemeMode("dark")
    expect(statusColors()).toEqual(STANDARD_STATUS.dark)
  })

  it("gives a preview without status colors the standard ones", async () => {
    registerBuiltinThemes([{
      id: "minimal",
      name: "Minimal",
      cssVars: { light: { ...cssVars.light, "--success": "lime", "--warning": "orange", "--info": "cyan" }, dark: cssVars.dark },
    }])
    await setTheme("minimal", "light")

    previewCustomTheme(":root { --background: red; } .dark { --background: maroon; }")

    expect(statusColors()).toEqual(STANDARD_STATUS.light)
  })

  it("keeps the standard success and info when a custom theme sets only warning", async () => {
    registerCustomThemes([{ ...customTheme, rawCss: ":root { --warning: olive; } .dark { --warning: gold; }" }])

    await setTheme("custom:ocean", "light")

    expect(statusColors()).toEqual({ ...STANDARD_STATUS.light, "--warning": "olive" })
  })

  it("leaves no status color of the last built-in theme on the page", async () => {
    registerBuiltinThemes([
      {
        id: "meridian",
        name: "Meridian",
        cssVars: { light: { ...cssVars.light, "--success": "lime", "--warning": "orange", "--info": "cyan" }, dark: cssVars.dark },
      },
      { id: "minimal", name: "Minimal", cssVars },
    ])
    await setTheme("meridian", "light")
    expect(statusColors()["--warning"]).toBe("orange")

    await setTheme("minimal")

    expect(statusColors()).toEqual(STANDARD_STATUS.light)
  })
})

describe("system theme changes while hidden", () => {
  function mockSystemDark(initial: boolean) {
    let matches = initial
    const listeners = new Set<(event: MediaQueryListEvent) => void>()
    vi.stubGlobal("matchMedia", vi.fn(() => ({
      get matches() {
        return matches
      },
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener)
      },
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener)
      },
    })))
    return {
      setMatches(next: boolean, dispatch = true) {
        matches = next
        if (dispatch) {
          listeners.forEach(listener => listener({ matches: next } as MediaQueryListEvent))
        }
      },
    }
  }

  function setDocumentHidden(hidden: boolean) {
    Object.defineProperty(document, "hidden", { value: hidden, configurable: true })
  }

  afterEach(() => {
    setDocumentHidden(false)
  })

  it("ignores transient prefers-color-scheme changes while hidden and does not repaint when visible again in the same scheme", async () => {
    const sys = mockSystemDark(true)
    setDocumentHidden(false)
    localStorage.setItem("theme", "auto")
    await initializeTheme()

    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(document.documentElement.style.backgroundColor).toBe("black")

    const events: Event[] = []
    const listener = (event: Event) => events.push(event)
    window.addEventListener("themechange", listener)

    setDocumentHidden(true)
    sys.setMatches(false)
    await Promise.resolve()

    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(document.documentElement.style.backgroundColor).toBe("black")
    expect(events).toEqual([])

    sys.setMatches(true, false)
    setDocumentHidden(false)
    document.dispatchEvent(new Event("visibilitychange"))
    await Promise.resolve()

    window.removeEventListener("themechange", listener)
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(document.documentElement.style.backgroundColor).toBe("black")
    expect(events).toEqual([])
  })

  it("syncs to the live system preference when becoming visible after a real OS change while hidden", async () => {
    const sys = mockSystemDark(true)
    setDocumentHidden(false)
    localStorage.setItem("theme", "auto")
    await initializeTheme()

    const events: Event[] = []
    const listener = (event: Event) => events.push(event)
    window.addEventListener("themechange", listener)

    setDocumentHidden(true)
    sys.setMatches(false)
    await Promise.resolve()
    expect(document.documentElement.classList.contains("dark")).toBe(true)

    setDocumentHidden(false)
    document.dispatchEvent(new Event("visibilitychange"))
    await Promise.resolve()

    window.removeEventListener("themechange", listener)
    expect(document.documentElement.classList.contains("dark")).toBe(false)
    expect(document.documentElement.style.backgroundColor).toBe("white")
    expect(events).toHaveLength(1)
  })

  it("applies system preference changes immediately while visible", async () => {
    const sys = mockSystemDark(true)
    setDocumentHidden(false)
    localStorage.setItem("theme", "auto")
    await initializeTheme()

    sys.setMatches(false)
    await Promise.resolve()

    expect(document.documentElement.classList.contains("dark")).toBe(false)
    expect(document.documentElement.style.backgroundColor).toBe("white")
  })
})
