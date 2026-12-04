/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

export function Skeleton({ className, still = false, ...props }: ComponentProps<"div"> & { still?: boolean }) {
  return <div data-slot="skeleton" aria-hidden="true" className={cn(!still && "animate-skeleton", "rounded-md bg-muted/60", className)} {...props} />
}
