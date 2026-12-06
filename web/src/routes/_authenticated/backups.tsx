/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { BackupsPending } from "@/components/layout/PendingPages"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/backups")({
  staticData: {
    title: { titleKey: "nav.backups", titleNs: "common" },
  },
  loader: ({ context }) => warmWhenSignedIn(context.queryClient, (client) => {
    void import("@/components/layout/page-warm").then(m => m.warmBackups(client))
  }),
  component: lazyPage(() => import("@/pages/InstanceBackups"), "InstanceBackups", ["instances"]),
  pendingComponent: BackupsPending,
})
