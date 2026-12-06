/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AppShellSkeleton } from "@/components/layout/AppShellSkeleton"
import { RoutePending } from "@/components/layout/PagePending"
import { ServerUnreachable } from "@/components/layout/ServerUnreachable"
import { InShellNotFound } from "@/pages/NotFound"
import { useAuth } from "@/hooks/useAuth"
import { AppLayout } from "@/layouts/AppLayout"
import { isDemo } from "@/lib/demo"
import { createFileRoute, Navigate, redirect, useLocation } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated")({
  staticData: { title: null },
  beforeLoad: ({ location }) => {
    if (isDemo && !location.pathname.includes("/instances")) {
      throw redirect({ to: "/instances/$instanceId", params: { instanceId: "1" } })
    }
  },
  component: AuthLayout,
  notFoundComponent: InShellNotFound,
})

function AuthLayout() {
  const { isAuthenticated, isLoading, serverUnreachable, isCheckingAuth, retryAuthCheck } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return <AppShellSkeleton pathname={location.pathname} search={location.search}><RoutePending /></AppShellSkeleton>
  }

  if (serverUnreachable) {
    return <ServerUnreachable retrying={isCheckingAuth} onRetry={retryAuthCheck} />
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" />
  }

  return <AppLayout />
}
