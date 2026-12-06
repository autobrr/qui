/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentProps } from "react"

import { useLoadingAge } from "@/lib/loading-handoff"
import { cn } from "@/lib/utils"

export function LoadingNote({ pulse = false, className, style, ...props }: ComponentProps<"span"> & { pulse?: boolean }) {
  const loadingAge = useLoadingAge()
  return <span data-slot="loading-note" className={cn(pulse ? "animate-skeleton" : "animate-appear", className)} style={{ ...loadingAge, ...style }} {...props} />
}
