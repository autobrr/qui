/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIsDesktopHeaderVisible, usePageHeaderSlot } from "@/components/layout/page-header-slot"
import { useTopBarTitleClassName } from "@/components/layout/top-bar-title"
import { Skeleton } from "@/components/ui/skeleton"
import { useRouteTitle } from "@/hooks/useTabTitle"
import { cn } from "@/lib/utils"
import { useMatch } from "@tanstack/react-router"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"

export function HeaderTitleSkeleton({ still = false }: { still?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Skeleton still={still} className="h-5 w-32" />
      <Skeleton still={still} className="h-3 w-64 max-w-full" />
    </div>
  )
}

export function PageSkeletonBlocks({ still = false, title }: { still?: boolean; title?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-6 p-4 lg:p-6">
      <div className="flex min-h-9 items-center md:hidden sideways:flex">
        {title ? <h1 className="text-2xl font-semibold tracking-tight">{title}</h1> : <Skeleton still={still} className="h-9 w-48" />}
      </div>
      <Skeleton still={still} className="h-56" />
    </div>
  )
}

export function PageSkeleton() {
  const { t } = useTranslation("common")
  const slot = usePageHeaderSlot()
  const desktopHeader = useIsDesktopHeaderVisible()
  const topBarTitleClassName = useTopBarTitleClassName()
  const title = useRouteTitle()

  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t("mobileNav.loading")}</span>
      {slot !== null && desktopHeader && createPortal(
        title ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h1 className={cn("truncate", topBarTitleClassName)}>{title}</h1>
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
        ) : <HeaderTitleSkeleton />,
        slot
      )}
      <PageSkeletonBlocks title={title} />
    </div>
  )
}

export function PagePending() {
  const inShell = useMatch({ from: "/_authenticated", shouldThrow: false }) !== undefined
  return inShell ? <PageSkeleton /> : null
}
