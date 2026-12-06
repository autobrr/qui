/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { warmWhenSignedIn } from "@/lib/query-client"
import { warmLastDay } from "@/lib/statistics-queries"
import { Dashboard, DashboardPending } from "@/pages/Dashboard"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/dashboard")({
  loader: ({ context }) => warmWhenSignedIn(context.queryClient, (client) => {
    void warmLastDay(client)
  }),
  component: Dashboard,
  pendingComponent: DashboardPending,
  staticData: {
    title: { titleKey: "nav.dashboard", titleNs: "common" },
  },
})
