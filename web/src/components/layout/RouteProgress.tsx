/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useRouterState } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

export function RouteProgress() {
  const { t } = useTranslation("common")
  const pending = useRouterState({ select: (state) => state.status === "pending" })

  if (!pending) return null

  return (
    <div role="progressbar" aria-label={t("mobileNav.loading")} className="pointer-events-none absolute inset-x-0 top-0 z-50 h-0.5 animate-appear">
      <div className="h-full w-full animate-pulse bg-primary motion-reduce:animate-none" />
    </div>
  )
}
