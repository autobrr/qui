/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { automationsSearchSchema } from "@/components/automations/tabs"
import { AutomationsPending } from "@/components/layout/PendingPages"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/automations")({
  staticData: {
    title: { titleKey: "nav.automations", titleNs: "common" },
  },
  validateSearch: automationsSearchSchema,
  loader: ({ context }) => warmWhenSignedIn(context.queryClient, (client) => {
    void import("@/components/layout/page-warm").then(m => m.warmAutomations(client))
  }),
  component: lazyPage(() => import("@/pages/Automations"), "AutomationsRoute", ["automations", "torrents", "instances"]),
  pendingComponent: AutomationsPending,
})
