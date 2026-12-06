/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TransfersPending } from "@/components/layout/PendingPages"
import { transfersSearchSchema } from "@/components/transfers/tabs"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/transfers")({
  staticData: {
    title: { titleKey: "nav.transfers", titleNs: "common" },
  },
  validateSearch: transfersSearchSchema,
  loaderDeps: ({ search }) => ({ tab: search.tab }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    void import("@/components/layout/page-warm").then(m => m.warmTransfers(client, deps.tab))
  }),
  component: lazyPage(() => import("@/pages/Transfers"), "TransfersRoute", ["transfers", "shares"]),
  pendingComponent: TransfersPending,
})
