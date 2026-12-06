/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { PageHeaderSlotContext } from "@/components/layout/page-header-slot"
import { useMemo, useState, type ReactNode } from "react"

export function PageHeaderSlotProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [utilitySlot, setUtilitySlot] = useState<HTMLElement | null>(null)
  const value = useMemo(() => ({ slot, setSlot, utilitySlot, setUtilitySlot }), [slot, utilitySlot])
  return <PageHeaderSlotContext.Provider value={value}>{children}</PageHeaderSlotContext.Provider>
}
