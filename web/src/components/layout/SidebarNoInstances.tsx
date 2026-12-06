/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { Skeleton } from "@/components/ui/skeleton"
import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

const actionClassName = "font-medium text-sidebar-foreground underline-offset-4 hover:underline"

export function SidebarNoInstances({ pending, hasInstances, iconOnly }: { pending: boolean; hasInstances: boolean; iconOnly: boolean }) {
  const { t } = useTranslation("common")

  if (pending) {
    return Array.from({ length: 3 }, (_, row) => (
      <Skeleton key={row} className="h-7 bg-sidebar-accent/50 motion-reduce:animate-appear" />
    ))
  }

  if (iconOnly) return null

  return (
    <div className="space-y-1 px-3 py-2 text-sm">
      <p className="text-sidebar-foreground/50">
        {hasInstances ? t("sidebar.allInstancesDisabled") : t("sidebar.noInstancesConfigured")}
      </p>
      {hasInstances ? (
        <Link to="/settings" search={{ tab: "instances" }} className={actionClassName}>
          {t("sidebar.enableInstance")}
        </Link>
      ) : (
        <Link to="/settings" search={{ tab: "instances", modal: "add-instance" }} className={actionClassName}>
          {t("sidebar.addInstance")}
        </Link>
      )}
    </div>
  )
}
