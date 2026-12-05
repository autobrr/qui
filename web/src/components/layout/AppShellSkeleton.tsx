/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { HeaderTitleSkeleton, PageSkeletonBlocks } from "@/components/layout/PageSkeleton"
import { Skeleton } from "@/components/ui/skeleton"
import { usePersistedCompactViewState } from "@/hooks/usePersistedCompactViewState"
import { usePersistedSidebarHidden, usePersistedSidebarIconOnly } from "@/hooks/usePersistedSidebarState"
import { readCachedInstances } from "@/lib/boot-cache"
import { getVersionLabel } from "@/lib/build-info"
import { cn } from "@/lib/utils"
import { Copyright, HardDrive } from "lucide-react"
import { Fragment, useState } from "react"
import { useTranslation } from "react-i18next"
import { NAV_ITEMS } from "./navigation"

const PHONE_TABS = 5
const HEADER_BUTTONS = 3

export function AppShellSkeleton() {
  const { t } = useTranslation("common")
  const [sidebarIconOnly] = usePersistedSidebarIconOnly()
  const [sidebarHidden] = usePersistedSidebarHidden()
  const { viewMode } = usePersistedCompactViewState("desktop")
  const [instanceCount] = useState(() => readCachedInstances()?.filter((instance) => instance.isActive).length ?? 0)
  const barHeight = viewMode === "dense" ? "h-12" : "h-16"
  const instanceRow = (
    <div className="flex h-8 items-center gap-3 px-3 text-muted-foreground/40 short:h-7">
      <HardDrive className="size-4 shrink-0" />
      {!sidebarIconOnly && <Skeleton still className="h-3 w-20" />}
    </div>
  )

  return (
    <div role="status" aria-busy="true" className="flex h-[calc(100dvh-var(--app-inset-top))] bg-background md:pt-(--app-fade-gap)">
      <span className="sr-only">{t("mobileNav.loading")}</span>
      <div aria-hidden="true" className="flex min-w-0 flex-1 animate-appear">
        <div className="flex min-w-0 flex-1 animate-pulse motion-reduce:animate-none">
          {!sidebarHidden && (
            <div className={cn("hidden shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex", sidebarIconOnly ? "w-16" : "w-64")}>
              <div className={cn("flex shrink-0 items-center justify-between pr-4.5 pl-6", barHeight)}>
                <Skeleton still className={sidebarIconOnly ? "size-4" : "h-5 w-14"} />
                {!sidebarIconOnly && <Skeleton still className="h-4 w-11" />}
              </div>
              <div className="flex min-h-0 flex-1 flex-col px-3">
                <div className="space-y-0.5 short:space-y-px">
                  {NAV_ITEMS.map((item) => (
                    <div key={item.id} className="flex h-8 items-center gap-3 px-3 text-muted-foreground/40 short:h-7">
                      <item.icon className="size-4 shrink-0" />
                      {!sidebarIconOnly && <Skeleton still className="h-3 w-28" />}
                    </div>
                  ))}
                </div>
                {instanceCount > 0 && (
                  <>
                    <div className="my-2 border-t border-sidebar-border short:my-1.5" />
                    {!sidebarIconOnly && <Skeleton still className="mx-3 my-0.5 h-3 w-20" />}
                    <div className="mt-1 space-y-0.5 short:space-y-px">
                      {instanceCount > 1 && (
                        <>
                          {instanceRow}
                          <div className="my-1 border-t border-sidebar-border" />
                        </>
                      )}
                      {Array.from({ length: instanceCount }, (_, row) => <Fragment key={row}>{instanceRow}</Fragment>)}
                    </div>
                  </>
                )}
              </div>
              <div className="shrink-0 px-3 pt-1.5 pb-2">
                <div className="mb-1.5 border-t border-sidebar-border" />
                <div className="flex items-center justify-between gap-2 pl-3">
                  {!sidebarIconOnly && (
                    <div className="flex min-w-0 flex-col gap-1 text-10 font-medium text-sidebar-foreground/40 [overflow-wrap:anywhere]">
                      <span>{t("sidebar.version", { version: getVersionLabel() })}</span>
                      <span className="flex items-center gap-1">
                        <Copyright className="size-2.5" />
                        {new Date().getFullYear()} autobrr
                      </span>
                    </div>
                  )}
                  <Skeleton still className={sidebarIconOnly ? "size-6" : "h-6 w-19 shrink-0"} />
                </div>
              </div>
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className={cn("hidden shrink-0 items-center gap-1 border-b px-4 md:flex lg:px-6 sideways:hidden", barHeight)}>
              <HeaderTitleSkeleton still />
              <Skeleton still className="mr-1 h-9 w-22 xl:w-84" />
              {Array.from({ length: HEADER_BUTTONS }, (_, button) => <Skeleton key={button} still className="size-9" />)}
            </div>
            <div className="min-h-0 flex-1">
              <PageSkeletonBlocks still />
            </div>
            <div className="shrink-0 border-t border-border/50 lg:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
              <div className="flex h-16 items-center justify-around">
                {Array.from({ length: PHONE_TABS }, (_, tab) => (
                  <div key={tab} className="flex flex-col items-center gap-1.5">
                    <Skeleton still className="size-5" />
                    <Skeleton still className="h-2.5 w-12" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
