/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { themes, type Theme } from "@/config/themes"
import { useBuiltinThemes } from "@/hooks/useBuiltinThemes"
import { useKonamiEggFound } from "@/lib/konami-egg"
import { buildThemeCatalog, type ThemeVisibility } from "@/lib/theme-catalog"

export function useThemeCatalog(
  customThemes: readonly Theme[],
  picker?: { visibility: ThemeVisibility; currentThemeId: string }
): Theme[] {
  useBuiltinThemes()
  const konamiEggFound = useKonamiEggFound()
  return buildThemeCatalog(themes, customThemes, konamiEggFound, picker)
}
