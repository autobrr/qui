/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { themeLook } from "./themeLook"
import { parseThemeCSS } from "./themeParser"

function themeFile(header: string): string {
  return `/* @name: Lamp\n * ${header}\n */\n:root { --background: white; }\n.dark { --background: black; }\n`
}

describe("themeLook", () => {
  it.each([
    { header: "", mode: "light", dark: false, background: "white" },
    { header: "", mode: "dark", dark: true, background: "black" },
    { header: "@lightOnly: true", mode: "dark", dark: false, background: "white" },
    { header: "@darkOnly: true", mode: "light", dark: true, background: "black" },
    { header: "@lightOnly: false", mode: "dark", dark: true, background: "black" },
    { header: "@darkOnly: false", mode: "light", dark: false, background: "white" },
  ])("shows a theme file with the header $header in $mode mode with the background $background", ({ header, mode, dark, background }) => {
    const theme = parseThemeCSS(themeFile(header))
    if (!theme) throw new Error("the theme file did not parse")

    const look = themeLook(theme, mode === "dark")

    expect(look.dark).toBe(dark)
    expect(look.cssVars["--background"]).toBe(background)
  })
})
