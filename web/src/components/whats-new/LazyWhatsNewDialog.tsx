/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { lazy, Suspense, useState } from "react"
import type { WhatsNewDialogProps } from "./WhatsNewDialog"
import { loadWhatsNewDialog } from "./warm"

const WhatsNewDialog = lazy(() => loadWhatsNewDialog().then(module => ({ default: module.WhatsNewDialog })))

export function LazyWhatsNewDialog(props: WhatsNewDialogProps) {
  const [mounted, setMounted] = useState(props.open)
  if (props.open && !mounted) setMounted(true)
  if (!mounted) return null
  return (
    <Suspense>
      <WhatsNewDialog {...props} />
    </Suspense>
  )
}
