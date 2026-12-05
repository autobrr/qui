/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

export type ThemeLook = "light" | "dark"

export interface ThemePalettes {
  light: Record<string, string>
  dark: Record<string, string>
  onlyLook?: ThemeLook
}

export interface ShownLook {
  dark: boolean
  cssVars: Record<string, string>
}

export function readOnlyLook(themeCss: string): ThemeLook | undefined {
  if (/@lightOnly:\s*true/.test(themeCss)) return "light"
  if (/@darkOnly:\s*true/.test(themeCss)) return "dark"
  return undefined
}

export function themeLook(theme: { cssVars: ThemePalettes }, dark: boolean): ShownLook {
  const look = theme.cssVars.onlyLook ?? (dark ? "dark" : "light")
  return { dark: look === "dark", cssVars: theme.cssVars[look] }
}
