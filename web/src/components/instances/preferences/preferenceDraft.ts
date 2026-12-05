/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { PreferenceField } from "@/types"

import { labelsOf } from "./preferenceView"

export type PreferenceValues = Record<string, unknown>

export interface PreferenceDraft {
  saved: PreferenceValues
  values: PreferenceValues
}

export type PreferenceDraftAction =
  | { type: "set"; key: string; value: unknown; fields: readonly PreferenceField[]; start: PreferenceValues }
  | { type: "saved"; changed: PreferenceValues; start: PreferenceValues }

export function draftOf(draft: PreferenceDraft | null, start: PreferenceValues): PreferenceDraft {
  return draft ?? { saved: start, values: start }
}

function withValue({ saved, values }: PreferenceDraft, fields: readonly PreferenceField[], key: string, value: unknown): PreferenceValues {
  const next = { ...values, [key]: value }
  for (const field of fields) {
    const labels = field.dependsOn === key ? labelsOf(field) : undefined
    if (labels?.whenEnabled === undefined) continue
    if (value === false) {
      next[field.key] = labels.unlimited
    } else if (next[field.key] === labels.unlimited) {
      next[field.key] = saved[field.key] !== labels.unlimited ? saved[field.key] : labels.whenEnabled
    }
  }
  return next
}

export function preferenceDraftReducer(draft: PreferenceDraft | null, action: PreferenceDraftAction): PreferenceDraft {
  const current = draftOf(draft, action.start)
  switch (action.type) {
    case "set":
      return { ...current, values: withValue(current, action.fields, action.key, action.value) }
    case "saved":
      return { ...current, saved: { ...current.saved, ...action.changed } }
  }
}

export function changedValues({ saved, values }: PreferenceDraft): PreferenceValues {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key])))
}

export function changedTabs(fields: readonly PreferenceField[], changed: PreferenceValues): ReadonlySet<PreferenceField["tab"]> {
  return new Set(fields.filter(field => field.key in changed).map(field => field.tab))
}
