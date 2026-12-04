/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Badge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { cn } from "@/lib/utils"
import { ChevronDown, SlidersHorizontal } from "lucide-react"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

interface WorkflowAdvancedSectionProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  changed: string[]
  children: ReactNode
}

export function WorkflowAdvancedSection({ open, onOpenChange, changed, children }: WorkflowAdvancedSectionProps) {
  const { t } = useTranslation("instances")

  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md border px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent/40"
        >
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{t("preferences.workflowDialog.advanced.title")}</span>
            <span className="truncate text-xs text-muted-foreground">
              {changed.length > 0 ? changed.join(" · ") : t("preferences.workflowDialog.advanced.hint")}
            </span>
          </span>
          {changed.length > 0 && (
            <Badge variant="secondary" className="shrink-0">
              {t("preferences.workflowDialog.advanced.changedCount", { count: changed.length })}
            </Badge>
          )}
          <ChevronDown aria-hidden="true" className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-3">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
