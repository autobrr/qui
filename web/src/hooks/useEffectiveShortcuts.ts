/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useSyncExternalStore } from "react"
import type { CommandId, CommandOwner } from "@/lib/shortcuts/commands"
import type { EffectiveShortcuts } from "@/lib/shortcuts/effective-set"
import { getEffectiveShortcuts, subscribeEffectiveShortcuts } from "@/lib/shortcuts/store"

export function useEffectiveShortcuts(): EffectiveShortcuts<CommandId, CommandOwner> {
  return useSyncExternalStore(subscribeEffectiveShortcuts, getEffectiveShortcuts)
}
