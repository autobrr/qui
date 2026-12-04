/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { subscribeToCustomThemes } from "@/config/themes"
import { getCurrentTheme, getCurrentThemeMode, isDarkMode } from "@/utils/theme"
import { useSyncExternalStore } from "react"

function subscribe(onChange: () => void) {
  window.addEventListener("themechange", onChange)
  const stopCustomThemes = subscribeToCustomThemes(onChange)
  return () => {
    window.removeEventListener("themechange", onChange)
    stopCustomThemes()
  }
}

const currentDark = () => isDarkMode(getCurrentThemeMode())

export function useThemeState() {
  const currentMode = useSyncExternalStore(subscribe, getCurrentThemeMode)
  const currentTheme = useSyncExternalStore(subscribe, getCurrentTheme)
  const dark = useSyncExternalStore(subscribe, currentDark)
  return { currentMode, currentTheme, dark }
}
