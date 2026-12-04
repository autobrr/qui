/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// i18n-namespace: instances

export interface CustomGroupError {
  field: "id" | "keys"
  messageKey:
    | "preferences.workflowDialog.toast.groupIdEmpty"
    | "preferences.workflowDialog.toast.groupIdInvalid"
    | "preferences.workflowDialog.toast.selectGroupKey"
    | "preferences.workflowDialog.toast.groupExists"
}

export function customGroupError(id: string, keyCount: number, existingIds: string[]): CustomGroupError | null {
  if (!id.trim()) return { field: "id", messageKey: "preferences.workflowDialog.toast.groupIdEmpty" }
  if (!/^[a-zA-Z0-9_]+$/.test(id)) return { field: "id", messageKey: "preferences.workflowDialog.toast.groupIdInvalid" }
  if (keyCount === 0) return { field: "keys", messageKey: "preferences.workflowDialog.toast.selectGroupKey" }
  if (existingIds.includes(id)) return { field: "id", messageKey: "preferences.workflowDialog.toast.groupExists" }
  return null
}
