/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { QueryClient } from "@tanstack/react-query"

import { instanceCapabilitiesQuery } from "@/hooks/useInstanceCapabilities"
import type { InstanceMetadata } from "@/hooks/useInstanceMetadata"
import { instanceTrackersQueryOptions } from "@/hooks/useInstanceTrackers"
import { api } from "@/lib/api"

const metadataInFlight = new Set<number>()

async function warmMetadata(queryClient: QueryClient, instanceId: number) {
  const queryKey = ["instance-metadata", instanceId]
  const cached = queryClient.getQueryData<InstanceMetadata>(queryKey)
  if ((cached && !cached.placeholder) || metadataInFlight.has(instanceId)) return
  metadataInFlight.add(instanceId)
  try {
    const [categories, tags] = await Promise.all([api.getCategories(instanceId), api.getTags(instanceId)])
    queryClient.setQueryData<InstanceMetadata>(queryKey, { categories, tags })
  } catch {
    return
  } finally {
    metadataInFlight.delete(instanceId)
  }
}

export function warmWorkflowEditor(queryClient: QueryClient, instanceId: number) {
  void queryClient.prefetchQuery(instanceTrackersQueryOptions(instanceId))
  void queryClient.prefetchQuery(instanceCapabilitiesQuery(instanceId))
  void warmMetadata(queryClient, instanceId)
}
