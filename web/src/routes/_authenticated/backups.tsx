/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { warmBackups } from "@/components/layout/page-warm"
import { warmWhenSignedIn } from "@/lib/query-client"
import { InstanceBackups } from "@/pages/InstanceBackups"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/_authenticated/backups")({
  staticData: {
    title: { titleKey: "nav.backups", titleNs: "common" },
  },
  loader: ({ context }) => warmWhenSignedIn(context.queryClient, warmBackups),
  component: BackupsRoute,
})

function BackupsRoute() {
  return <InstanceBackups />
}
