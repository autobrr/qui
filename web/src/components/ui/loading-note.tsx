/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentProps } from "react"

import { useLoadingWait } from "@/lib/loading-handoff"
import { cn } from "@/lib/utils"

export function LoadingNote({ pulse = false, className, style, ...props }: ComponentProps<"span"> & { pulse?: boolean }) {
  const loadingWait = useLoadingWait()
  return <span ref={loadingWait.ref} data-slot="loading-note" className={cn(pulse ? "animate-skeleton" : "animate-appear", className)} style={{ ...loadingWait.style, ...style }} {...props} />
}
