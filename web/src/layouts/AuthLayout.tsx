/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AppShellSkeleton } from "@/components/layout/AppShellSkeleton"
import { RoutePending } from "@/components/layout/PagePending"
import { ServerUnreachable } from "@/components/layout/ServerUnreachable"
import { useAuth } from "@/hooks/useAuth"
import { AppLayout } from "@/layouts/AppLayout"
import { readCachedInstances } from "@/lib/boot-cache"
import { isSignedInHint } from "@/lib/boot-prefetch"
import { Navigate, useLocation } from "@tanstack/react-router"
import { useState } from "react"

function AuthLoadingShell() {
  const location = useLocation()
  return (
    <AppShellSkeleton pathname={location.pathname} search={location.search}>
      <RoutePending />
    </AppShellSkeleton>
  )
}

export function AuthLayout() {
  const { isAuthenticated, isLoading, serverUnreachable, isCheckingAuth, retryAuthCheck } = useAuth()
  const [canBootOptimistically] = useState(() => isSignedInHint() && readCachedInstances() !== undefined)

  if (isLoading) {
    if (canBootOptimistically) {
      return <AppLayout />
    }
    return <AuthLoadingShell />
  }

  if (serverUnreachable) {
    return <ServerUnreachable retrying={isCheckingAuth} onRetry={retryAuthCheck} />
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" />
  }

  return <AppLayout />
}
