/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { crossSeedSearchSchema } from "@/components/cross-seed/tabs"
import { CrossSeedPending } from "@/components/layout/PendingPages"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/cross-seed")({
  staticData: {
    title: { titleKey: "nav.crossSeed", titleNs: "common" },
  },
  validateSearch: crossSeedSearchSchema,
  loaderDeps: ({ search }) => ({ tab: search.tab }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    void import("@/components/layout/page-warm").then(m => m.warmCrossSeed(client))
    if (deps.tab) {
      const tab = deps.tab
      void import("@/components/cross-seed/SectionStatus").then(m => m.prefetchCrossSeedSection(client, tab))
    }
  }),
  component: lazyPage(() => import("@/pages/CrossSeedPage"), "CrossSeedRoute", ["crossseed", "instances"]),
  pendingComponent: CrossSeedPending,
})
