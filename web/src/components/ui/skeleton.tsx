/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentProps } from "react"

import { useLoadingWait } from "@/lib/loading-handoff"
import { cn } from "@/lib/utils"

export function Skeleton({ className, still = false, style, ...props }: ComponentProps<"div"> & { still?: boolean }) {
  const loadingWait = useLoadingWait()
  return <div ref={still ? undefined : loadingWait.ref} data-slot="skeleton" aria-hidden="true" className={cn(!still && "animate-skeleton", "rounded-md bg-muted/60", className)} style={still ? style : { ...loadingWait.style, ...style }} {...props} />
}
