/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { FALLBACK_THEME } from "@/utils/themeLoader";
import type { ThemePalettes } from "@/utils/themeLook";
import { cachedThemeJson } from "@/lib/theme-storage";

export interface Theme {
  id: string;
  name: string;
  isPremium?: boolean;
  description?: string;
  variations?: string[];
  isCustom?: boolean;
  locked?: boolean;
  rawCss?: string;
  cssVars: ThemePalettes;
}

export function parseCachedTheme(raw: string | null): Theme | null {
  try {
    const theme = raw ? JSON.parse(raw) as Theme : null;
    if (theme?.id && theme.id !== FALLBACK_THEME.id && theme.cssVars?.light && theme.cssVars?.dark) {
      return theme;
    }
    return null;
  } catch {
    return null;
  }
}

function hydrateCachedTheme(): Theme[] {
  const cached = parseCachedTheme(cachedThemeJson());
  return cached ? [cached] : [];
}

export const themes: Theme[] = [FALLBACK_THEME, ...hydrateCachedTheme()];

export function registerBuiltinThemes(list: Theme[]): void {
  if (list.length === 0) return;
  themes.splice(0, themes.length, ...list);
}

let customThemes: Theme[] = [];

const customThemeListeners = new Set<() => void>();

export function subscribeToCustomThemes(listener: () => void): () => void {
  customThemeListeners.add(listener);
  return () => {
    customThemeListeners.delete(listener);
  };
}

export function registerCustomThemes(list: Theme[]): void {
  customThemes = list;
  customThemeListeners.forEach(listener => listener());
}

export function getThemeById(id: string): Theme | undefined {
  return themes.find(theme => theme.id === id) ?? customThemes.find(theme => theme.id === id);
}

export function getDefaultTheme(): Theme {
  return themes.find(theme => theme.id === "minimal") || themes[0];
}

export { themes as default };
