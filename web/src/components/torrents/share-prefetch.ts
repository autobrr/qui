/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { shareSettingsQueryOptions } from "@/components/shares/share-settings-query"
import { queryClient } from "@/lib/query-client"

export function prefetchShareSettings(): void {
  void queryClient.prefetchQuery(shareSettingsQueryOptions)
}
