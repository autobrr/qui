/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ChevronDown } from "lucide-react"
import { useState, type ReactNode } from "react"

interface RestorePlanGroupProps {
  label: string
  count: number
  defaultOpen?: boolean
  children: ReactNode | (() => ReactNode)
}

export function RestorePlanGroup({ label, count, defaultOpen = false, children }: RestorePlanGroupProps) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group mb-1 flex min-h-8 w-full items-center gap-2 rounded-md px-1 text-left text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50">
        <ChevronDown aria-hidden="true" className="size-4 transition-transform group-data-[state=closed]:-rotate-90" />
        <span>{label}</span>
        <span className="tabular-nums">({count})</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {open ? (typeof children === "function" ? children() : children) : null}
      </CollapsibleContent>
    </Collapsible>
  )
}
