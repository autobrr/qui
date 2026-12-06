/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useBootDeferred } from "@/lib/boot-defer"
import { preloadable } from "@/lib/preloadable"
import { setSupportOpen, useSupportOpen } from "./open"

const SupportDialog = preloadable(() => import("./SupportDialog").then(m => m.SupportDialog))

export function LazySupportDialogRoot() {
  const open = useSupportOpen()
  const loaded = SupportDialog.useLoaded()
  if (useBootDeferred()) void SupportDialog.preload()
  if (!open && !loaded) return null

  return <SupportDialog open={open} onOpenChange={setSupportOpen} />
}
