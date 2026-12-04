/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import { queryOptions } from "@tanstack/react-query"

export function reannounceActivityQueryOptions(instanceId: number) {
  return queryOptions({
    queryKey: ["instance-reannounce-activity", instanceId],
    queryFn: () => api.getInstanceReannounceActivity(instanceId, 0),
    staleTime: 5000,
  })
}
