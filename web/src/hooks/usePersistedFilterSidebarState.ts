/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import {
  FILTER_SIDEBAR_COLLAPSED_KEY,
  FILTER_SIDEBAR_RAIL_KEY,
  FILTER_SIDEBAR_WIDTH_KEY,
  parseJsonBoolean,
  useClientSetting
} from "@/lib/client-settings"
import { parseFilterSidebarWidth, serializeFilterSidebarWidth } from "@/lib/filter-sidebar"

export function usePersistedFilterSidebarState(defaultCollapsed: boolean = false) {
  return useClientSetting<boolean>(FILTER_SIDEBAR_COLLAPSED_KEY, {
    defaultValue: defaultCollapsed,
    parse: parseJsonBoolean,
  })
}

export function usePersistedFilterSidebarRail() {
  return useClientSetting<boolean>(FILTER_SIDEBAR_RAIL_KEY, {
    defaultValue: false,
    parse: parseJsonBoolean,
  })
}

export function usePersistedFilterSidebarWidth() {
  return useClientSetting<number | null>(FILTER_SIDEBAR_WIDTH_KEY, {
    defaultValue: null,
    parse: parseFilterSidebarWidth,
    serialize: serializeFilterSidebarWidth,
  })
}
