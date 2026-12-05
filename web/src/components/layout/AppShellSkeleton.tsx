/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { PageSkeletonBlocks } from "@/components/layout/PageSkeleton"
import { Skeleton } from "@/components/ui/skeleton"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { usePersistedSidebarHidden, usePersistedSidebarIconOnly } from "@/hooks/usePersistedSidebarState"
import { cn } from "@/lib/utils"
import { useTranslation } from "react-i18next"
import { NAV_ITEMS } from "./navigation"

export function AppShellSkeleton() {
  const { t } = useTranslation("common")
  const [sidebarIconOnly] = usePersistedSidebarIconOnly()
  const [sidebarHidden] = usePersistedSidebarHidden()
  const { viewMode } = usePersistedCompactViewState("desktop")
  const barHeight = viewMode === "dense" ? "h-12" : "h-16"

  return (
    <div role="status" aria-busy="true" className="flex h-[calc(100dvh-var(--app-inset-top))] bg-background md:pt-(--app-fade-gap)">
      <span className="sr-only">{t("mobileNav.loading")}</span>
      <div aria-hidden="true" className="flex min-w-0 flex-1 animate-appear">
        <div className="flex min-w-0 flex-1 animate-pulse motion-reduce:animate-none">
          {!sidebarHidden && (
            <div className={cn("hidden shrink-0 flex-col border-r lg:flex", sidebarIconOnly ? "w-16" : "w-64")}>
              <div className={cn("flex shrink-0 items-center pl-6", barHeight)}>
                {!sidebarIconOnly && <Skeleton still className="h-5 w-14" />}
              </div>
              <div className="space-y-0.5 px-3 short:space-y-px">
                {NAV_ITEMS.map((item) => (
                  <div key={item.id} className="flex h-8 items-center gap-3 px-3 text-muted-foreground/40 short:h-7">
                    <item.icon className="size-4 shrink-0" />
                    {!sidebarIconOnly && <Skeleton still className="h-3 w-28" />}
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className={cn("hidden shrink-0 items-center border-b px-4 md:flex lg:px-6 sideways:hidden", barHeight)}>
              <Skeleton still className="h-5 w-40" />
            </div>
            <PageSkeletonBlocks still />
          </div>
        </div>
      </div>
    </div>
  )
}
