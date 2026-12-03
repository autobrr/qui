/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Theme } from "@/config/themes"
import { cacheAppliedTheme } from "@/lib/theme-storage"
import type { ThemeLook } from "@/utils/themeLook"

const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "index.html"), "utf8")
const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ""

function lamp(onlyLook?: ThemeLook): Theme {
  return { id: "lamp", name: "Lamp", cssVars: { light: {}, dark: {}, ...(onlyLook && { onlyLook }) } }
}

function paintsDark(search = ""): boolean {
  window.history.replaceState(null, "", `/${search}`)
  new Function(inlineScript)()
  return document.documentElement.classList.contains("dark")
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false })))
})

afterEach(() => {
  window.history.replaceState(null, "", "/")
  localStorage.clear()
  document.documentElement.style.backgroundColor = ""
  document.documentElement.classList.remove("dark")
  vi.unstubAllGlobals()
})

describe("index.html paint script", () => {
  it.each<{ name: string; onlyLook?: ThemeLook; mode: string; dark: boolean }>([
    { name: "an ordinary theme light in light mode", mode: "light", dark: false },
    { name: "an ordinary theme dark in dark mode", mode: "dark", dark: true },
    { name: "a theme with only a light look light in dark mode", onlyLook: "light", mode: "dark", dark: false },
    { name: "a theme with only a dark look dark in light mode", onlyLook: "dark", mode: "light", dark: true },
  ])("paints $name before the app loads", ({ onlyLook, mode, dark }) => {
    localStorage.setItem("theme", mode)
    cacheAppliedTheme(lamp(onlyLook), {})

    expect(paintsDark()).toBe(dark)
  })

  it.each<{ onlyLook: ThemeLook; mode: string; dark: boolean }>([
    { onlyLook: "light", mode: "dark", dark: true },
    { onlyLook: "dark", mode: "light", dark: false },
  ])("paints an ordinary theme in $mode mode after a theme with only a $onlyLook look", ({ onlyLook, mode, dark }) => {
    localStorage.setItem("theme", mode)
    cacheAppliedTheme(lamp(onlyLook), {})
    cacheAppliedTheme(lamp(), {})

    expect(paintsDark()).toBe(dark)
  })

  it("paints the default theme light in light mode in a default theme visit, after a theme with only a dark look", () => {
    localStorage.setItem("theme", "light")
    cacheAppliedTheme(lamp("dark"), {})

    expect(paintsDark("?theme=default")).toBe(false)
  })
})
