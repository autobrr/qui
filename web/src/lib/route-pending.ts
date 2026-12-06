/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { AnyRouter } from "@tanstack/react-router"

export function showPendingOnFirstLoadOnly(router: AnyRouter, shellRouteId: string): void {
  for (const route of Object.values(router.routesById)) {
    if (route.children) route.update({ pendingMs: Infinity })
  }
  router.update({ ...router.options, defaultPendingMs: 0, defaultPendingMinMs: 0 })
  const stop = router.subscribe("onResolved", () => {
    if (!router.state.matches.some((match) => match.routeId === shellRouteId)) return
    stop()
    router.update({ ...router.options, defaultPendingMs: Infinity })
  })
}
