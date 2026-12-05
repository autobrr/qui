/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { InstanceCrossSeedCompletionSettings, SitePick } from "@/types"

export const MAX_COMPLETION_DELAY_SECONDS = 600

export interface CompletionFormState {
  enabled: boolean
  categories: string[]
  tags: string[]
  excludeCategories: string[]
  excludeTags: string[]
  sitePick: SitePick
  bypassTorznabCache: boolean
  delaySeconds: number
}

export type CompletionSettingsPayload = Omit<InstanceCrossSeedCompletionSettings, "instanceId">

export interface CompletionSave {
  id: number
  settings: CompletionSettingsPayload
}

const DEFAULT_COMPLETION_FORM: CompletionFormState = {
  enabled: false,
  categories: [],
  tags: [],
  excludeCategories: [],
  excludeTags: [],
  sitePick: { indexerIds: [], gazelleSites: [] },
  bypassTorznabCache: false,
  delaySeconds: 0,
}

export function settingsToForm(settings: InstanceCrossSeedCompletionSettings | undefined): CompletionFormState {
  if (!settings) return DEFAULT_COMPLETION_FORM
  return {
    enabled: settings.enabled,
    categories: settings.categories ?? [],
    tags: settings.tags ?? [],
    excludeCategories: settings.excludeCategories ?? [],
    excludeTags: settings.excludeTags ?? [],
    sitePick: { indexerIds: settings.indexerIds ?? [], gazelleSites: settings.gazelleSites ?? [] },
    bypassTorznabCache: settings.bypassTorznabCache ?? false,
    delaySeconds: settings.delaySeconds ?? 0,
  }
}

export function formToSettings(form: CompletionFormState): CompletionSettingsPayload {
  return {
    enabled: form.enabled,
    categories: form.categories,
    tags: form.tags,
    excludeCategories: form.excludeCategories,
    excludeTags: form.excludeTags,
    ...form.sitePick,
    bypassTorznabCache: form.bypassTorznabCache,
    delaySeconds: form.delaySeconds,
  }
}
