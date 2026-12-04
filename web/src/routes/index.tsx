/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { createFileRoute, Navigate } from "@tanstack/react-router"
import { AppShellSkeleton } from "@/components/layout/AppShellSkeleton"
import { useAuth } from "@/hooks/useAuth"

export const Route = createFileRoute("/")({
  staticData: { title: null },
  component: IndexComponent,
})

function IndexComponent() {
  const { isAuthenticated, isLoading, serverUnreachable } = useAuth()

  if (isLoading) {
    return <AppShellSkeleton />
  }

  if (!isAuthenticated && !serverUnreachable) {
    return <Navigate to="/login" />
  }

  return <Navigate to="/dashboard" />
}
