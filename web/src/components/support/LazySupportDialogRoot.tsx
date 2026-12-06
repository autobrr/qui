/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { lazy, Suspense } from "react"
import { setSupportOpen, useSupportOpen } from "./open"

const LazySupportDialog = lazy(() => import("./SupportDialog").then(m => ({ default: m.SupportDialog })))

export function LazySupportDialogRoot() {
  const open = useSupportOpen()
  if (!open) return null

  return (
    <Suspense fallback={null}>
      <LazySupportDialog open onOpenChange={setSupportOpen} />
    </Suspense>
  )
}
