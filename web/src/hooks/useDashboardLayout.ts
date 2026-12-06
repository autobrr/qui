/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readClientSetting, useClientSetting } from "@/lib/client-settings"
import {
  DASHBOARD_LAYOUT_SETTING_KEY,
  DEFAULT_DASHBOARD_LAYOUT,
  isDashboardLayoutEqual,
  parseDashboardLayout,
  type DashboardLayout
} from "@/lib/dashboard-layout"

const SETTING = {
  defaultValue: DEFAULT_DASHBOARD_LAYOUT,
  parse: parseDashboardLayout,
}

export function hasCustomDashboardLayout(): boolean {
  return !isDashboardLayoutEqual(readClientSetting(DASHBOARD_LAYOUT_SETTING_KEY, SETTING), DEFAULT_DASHBOARD_LAYOUT)
}

export function useDashboardLayout(): [DashboardLayout, (value: DashboardLayout) => void] {
  return useClientSetting<DashboardLayout>(DASHBOARD_LAYOUT_SETTING_KEY, SETTING)
}
