/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useClientSetting } from "@/lib/client-settings"
import type { PeriodPreset } from "@/lib/statistics"
import { STATISTICS_PERIOD_KEY, STATISTICS_PERIOD_SETTING } from "@/lib/statistics-queries"

export function useStatisticsPeriod(): [PeriodPreset, (value: PeriodPreset) => void] {
  return useClientSetting<PeriodPreset>(STATISTICS_PERIOD_KEY, STATISTICS_PERIOD_SETTING)
}
