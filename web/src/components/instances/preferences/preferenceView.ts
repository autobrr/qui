/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { api } from "@/lib/api"
import type { PreferenceField } from "@/types"
import { queryOptions, useQuery } from "@tanstack/react-query"

import { preferenceTabLabels } from "./labels"

type PreferenceTab = PreferenceField["tab"]

export const preferenceViewKey = (instanceId: number) => ["instance-preference-view", instanceId] as const
export const networkBindingKey = (instanceId: number) => ["instance-network-binding", instanceId] as const

export const PREFERENCE_VIEW_FRESH_MS = 30_000

export const preferenceViewOptions = (instanceId: number) => queryOptions({
  queryKey: preferenceViewKey(instanceId),
  queryFn: () => api.getInstancePreferenceView(instanceId),
  staleTime: PREFERENCE_VIEW_FRESH_MS,
})

export const loadPreferencesForm = () => import("./PreferencesForm")

export function usePreferenceView(instanceId: number) {
  return useQuery(preferenceViewOptions(instanceId))
}

export function labelsOf(field: PreferenceField) {
  return preferenceTabLabels[field.tab].fields[field.key]
}

export function preferenceTabsOf(fields: PreferenceField[]): PreferenceTab[] {
  return (Object.keys(preferenceTabLabels) as PreferenceTab[]).filter(tab =>
    fields.some(field => field.tab === tab && labelsOf(field))
  )
}
