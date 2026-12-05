/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import { useMatch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

export function PageSkeletonBlocks({ still = false }: { still?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-6 p-4 lg:p-6">
      <Skeleton still={still} className="h-9 w-48 md:hidden sideways:block" />
      <Skeleton still={still} className="h-56" />
    </div>
  )
}

export function PageSkeleton() {
  const { t } = useTranslation("common")

  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t("mobileNav.loading")}</span>
      <PageSkeletonBlocks />
    </div>
  )
}

export function PagePending() {
  const inShell = useMatch({ from: "/_authenticated", shouldThrow: false }) !== undefined
  return inShell ? <PageSkeleton /> : null
}
