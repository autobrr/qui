/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { cn } from "@/lib/utils"

export function useTopBarTitleClassName() {
  const { viewMode } = usePersistedCompactViewState("desktop")
  return cn("font-semibold leading-tight tracking-tight", viewMode === "dense" ? "text-sm" : "text-lg")
}
