/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useTranslation } from "react-i18next"
import { NAV_ITEMS } from "./navigation"

export function AppShellSkeleton() {
  const { t } = useTranslation("common")

  return (
    <div role="status" aria-busy="true" className="flex h-[calc(100dvh-var(--app-inset-top))] bg-background">
      <span className="sr-only">{t("mobileNav.loading")}</span>
      <div aria-hidden="true" className="flex min-w-0 flex-1 animate-appear">
        <div className="flex min-w-0 flex-1 animate-pulse motion-reduce:animate-none">
          <div className="hidden w-64 shrink-0 flex-col gap-3 border-r px-3 py-4 lg:flex">
            <div className="mb-3 h-8 w-24 rounded-md bg-muted/60" />
            {NAV_ITEMS.map((item) => (
              <div key={item.id} className="flex h-7 items-center gap-3 px-2 text-muted-foreground/40">
                <item.icon className="size-4 shrink-0" />
                <div className="h-3 w-28 rounded bg-muted/60" />
              </div>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-6 p-4 lg:p-6">
            <div className="h-9 w-48 rounded-md bg-muted/60" />
            <div className="h-56 rounded-md bg-muted/60" />
          </div>
        </div>
      </div>
    </div>
  )
}
