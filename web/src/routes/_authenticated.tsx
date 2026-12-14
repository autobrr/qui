/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { StandaloneRouteError } from "@/components/layout/RouteError"
import { AuthLayout } from "@/layouts/AuthLayout"
import { isDemo } from "@/lib/demo"
import { InShellNotFound } from "@/pages/NotFound"
import { createFileRoute, redirect } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated")({
  staticData: { title: null },
  beforeLoad: ({ location }) => {
    if (isDemo && !location.pathname.includes("/instances")) {
      throw redirect({ to: "/instances/$instanceId", params: { instanceId: "1" } })
    }
  },
  component: AuthLayout,
  errorComponent: StandaloneRouteError,
  notFoundComponent: InShellNotFound,
})
