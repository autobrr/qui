/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChevronDown } from "lucide-react"
import { useState, type ReactNode } from "react"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"

interface DisclosureProps {
  title: ReactNode
  summary?: ReactNode
  defaultOpen?: boolean
  forceOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}

export function Disclosure({ title, summary, defaultOpen = false, forceOpen = false, onOpenChange, children }: DisclosureProps) {
  const [userOpen, setUserOpen] = useState(defaultOpen)
  const open = userOpen || forceOpen

  return (
    <Collapsible open={open} onOpenChange={value => {
      setUserOpen(value)
      onOpenChange?.(value)
    }} className="rounded-lg border border-border/70">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted/50 md:min-h-10">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          {summary && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{summary}</span>}
        </span>
        <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-4 border-t border-border/70 p-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}
