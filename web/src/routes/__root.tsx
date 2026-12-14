/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createRootRouteWithContext, redirect } from "@tanstack/react-router"
import type { RouterContext } from "@/lib/query-client"
import { StandaloneRouteError } from "@/components/layout/RouteError"
import { RootLayout } from "@/layouts/RootLayout"
import { ShellNotFound } from "@/pages/NotFound"

export const Route = createRootRouteWithContext<RouterContext>()({
  staticData: { title: null },
  beforeLoad: ({ location }) => {
    if (location.pathname.endsWith("/index.html")) {
      throw redirect({ to: "/", search: location.search })
    }
  },
  component: RootLayout,
  errorComponent: StandaloneRouteError,
  notFoundComponent: ShellNotFound,
})
