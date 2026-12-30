/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { instancePreferencesQuery } from "@/hooks/useInstancePreferences"
import type { InstanceCapabilities } from "@/types"
import { useQuery } from "@tanstack/react-query"

export function useSubcategoriesSettled(
  instanceId: number,
  capabilities: InstanceCapabilities | undefined,
  hasReceivedCategoriesData: boolean
): boolean {
  const { isPending: preferencesPending } = useQuery({ ...instancePreferencesQuery(instanceId), enabled: false })
  if (!hasReceivedCategoriesData) return false
  if (instanceId <= 0) return true
  if (!capabilities?.webAPIVersion) return false
  return !capabilities.supportsSubcategories || Boolean(capabilities.subcategoriesAlwaysEnabled) || !preferencesPending
}
