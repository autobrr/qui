/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { Theme } from "@/config/themes"
import { buildThemeCatalog, themeMatchesSearch } from "@/lib/theme-catalog"
import { describe, expect, it } from "vitest"

function makeTheme(
  id: string,
  options: Pick<Theme, "isPremium" | "isCustom"> = {}
): Theme {
  return {
    id,
    name: id,
    ...options,
    cssVars: {
      light: {},
      dark: {},
    },
  }
}

describe("buildThemeCatalog", () => {
  it("keeps every theme in free, premium, custom order", () => {
    const builtInThemes = [
      makeTheme("premium-one", { isPremium: true }),
      makeTheme("free-one"),
      makeTheme("premium-two", { isPremium: true }),
      makeTheme("free-two"),
    ]
    const customThemes = [
      makeTheme("custom-one", { isCustom: true }),
      makeTheme("custom-two", { isCustom: true }),
    ]

    const catalog = buildThemeCatalog(builtInThemes, customThemes, false)

    expect(catalog.map((theme) => theme.id)).toEqual([
      "free-one",
      "free-two",
      "premium-one",
      "premium-two",
      "custom-one",
      "custom-two",
    ])
  })

  it("does not mutate either source list", () => {
    const builtInThemes = [
      makeTheme("premium", { isPremium: true }),
      makeTheme("free"),
    ]
    const customThemes = [makeTheme("custom", { isCustom: true })]

    buildThemeCatalog(builtInThemes, customThemes, false)

    expect(builtInThemes.map((theme) => theme.id)).toEqual(["premium", "free"])
    expect(customThemes.map((theme) => theme.id)).toEqual(["custom"])
  })
})

describe("the theme of the Konami egg", () => {
  const builtInThemes = [
    makeTheme("free"),
    makeTheme("nord", { isPremium: true }),
    makeTheme("phosphor", { isPremium: true }),
    makeTheme("solitude", { isPremium: true }),
  ]
  const themeMenu = { visibility: {}, currentThemeId: "free" }

  it.each([
    { name: "is not in the Settings list before the egg is found", found: false, picker: undefined, expected: ["free", "nord", "solitude"] },
    { name: "is in the Settings list once the egg is found", found: true, picker: undefined, expected: ["free", "nord", "phosphor", "solitude"] },
    { name: "is not in the theme menu before the egg is found", found: false, picker: themeMenu, expected: ["free", "nord"] },
    { name: "is in the theme menu by default once the egg is found", found: true, picker: themeMenu, expected: ["free", "nord", "phosphor"] },
    { name: "stays out of the theme menu of a user who hid it", found: true, picker: { ...themeMenu, visibility: { phosphor: false } }, expected: ["free", "nord"] },
    { name: "is not in the theme menu before the egg is found, also while it is in use", found: false, picker: { ...themeMenu, currentThemeId: "phosphor" }, expected: ["free", "nord"] },
  ])("$name", ({ found, picker, expected }) => {
    expect(buildThemeCatalog(builtInThemes, [], found, picker).map((theme) => theme.id)).toEqual(expected)
  })
})

describe("themeMatchesSearch", () => {
  const harbor: Theme = { ...makeTheme("harbor"), name: "Harbor Dusk", description: "Teal water at sunset" }

  it("matches the name or the description in any case, and an empty search matches every theme", () => {
    expect(themeMatchesSearch(harbor, "  HARBOR ")).toBe(true)
    expect(themeMatchesSearch(harbor, "sunset")).toBe(true)
    expect(themeMatchesSearch(harbor, "")).toBe(true)
    expect(themeMatchesSearch(harbor, "nord")).toBe(false)
  })
})
