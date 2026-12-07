/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { preloadable } from "@/lib/preloadable"

export const LazyDashboardLayoutEditor = preloadable(
  () => import("./DashboardLayoutEditor").then(m => m.DashboardLayoutEditor)
)
