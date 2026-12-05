/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient } from "@tanstack/react-query"

import { loadPreferencesForm, preferenceViewOptions } from "./preferences/preferenceView"

export function warmInstancePreferences(queryClient: QueryClient, instanceId: number) {
  void loadPreferencesForm()
  void queryClient.prefetchQuery(preferenceViewOptions(instanceId))
}
