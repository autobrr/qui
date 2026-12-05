/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ChevronDown } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Trans, useTranslation } from "react-i18next"

interface PreferenceSectionProps {
  labelKey?: string
  descriptionKey?: string
  folded: boolean
  count: number
  children: ReactNode
}

export function PreferenceSection({ labelKey, descriptionKey, folded, count, children }: PreferenceSectionProps) {
  const { t } = useTranslation("instances")
  const [open, setOpen] = useState(false)
  const description = descriptionKey && (
    <p className="text-sm text-muted-foreground">
      <Trans ns="instances" i18nKey={descriptionKey} components={{ code: <code className="font-mono" /> }} />
    </p>
  )

  if (folded && labelKey) {
    return (
      <Collapsible open={open} onOpenChange={setOpen} asChild>
        <section className="space-y-4">
          <div className="space-y-1">
            <CollapsibleTrigger className="group -mx-1.5 flex min-h-9 w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10">
              <h3 className="text-base font-medium">{t(labelKey)}</h3>
              <span className="text-sm text-muted-foreground">{t("preferences.dialog.sectionCount", { count })}</span>
              <ChevronDown aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            {description}
          </div>
          <CollapsibleContent className="space-y-4">{children}</CollapsibleContent>
        </section>
      </Collapsible>
    )
  }

  return (
    <section className="space-y-4">
      {labelKey && (
        <div className="space-y-1">
          <h3 className="text-base font-medium">{t(labelKey)}</h3>
          {description}
        </div>
      )}
      {children}
    </section>
  )
}
