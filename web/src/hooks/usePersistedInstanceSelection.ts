/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readClientSetting, useClientSetting } from "@/lib/client-settings"

const parseInstanceId = (raw: string): number | undefined => {
  const parsed = JSON.parse(raw)
  if (typeof parsed !== "number") throw new Error("invalid instance id")
  return parsed
}

const serializeInstanceId = (value: number | undefined): string =>
  typeof value === "number" ? JSON.stringify(value) : ""

const instanceSelectionKey = (storageNamespace: string) => `qui-selected-instance-${storageNamespace}`

const INSTANCE_SELECTION: { defaultValue: number | undefined; parse: (raw: string) => number | undefined; serialize: (value: number | undefined) => string } = {
  defaultValue: undefined,
  parse: parseInstanceId,
  serialize: serializeInstanceId,
}

export function usePersistedInstanceSelection(storageNamespace: string) {
  return useClientSetting<number | undefined>(instanceSelectionKey(storageNamespace), INSTANCE_SELECTION)
}

export function readPersistedInstanceSelection(storageNamespace: string): number | undefined {
  return readClientSetting<number | undefined>(instanceSelectionKey(storageNamespace), INSTANCE_SELECTION)
}

export function resolveInstanceSelection(
  instances: Array<{ id: number; connected: boolean }> | undefined,
  selected: number | undefined
): number | undefined {
  if (!instances) return selected
  if (instances.length === 0) return undefined
  if (selected !== undefined && instances.some((i) => i.id === selected)) return selected
  const fallback = instances.find((i) => i.connected) ?? instances[0]
  return fallback.id
}
