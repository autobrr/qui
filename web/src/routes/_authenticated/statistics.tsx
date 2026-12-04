/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { warmWhenSignedIn } from "@/lib/query-client"
import { PERIOD_PRESETS, type PeriodPreset } from "@/lib/statistics"
import { warmStatistics } from "@/lib/statistics-queries"
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router"
import { z } from "zod"

const statisticsSearchSchema = z.object({
  period: z.enum(PERIOD_PRESETS as [PeriodPreset, ...PeriodPreset[]]).optional().catch(undefined),
})

export const Route = createFileRoute("/_authenticated/statistics")({
  validateSearch: statisticsSearchSchema,
  loaderDeps: ({ search }) => ({ period: search.period }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    void warmStatistics(client, deps.period)
  }),
  component: lazyRouteComponent(() => import("@/pages/Statistics"), "StatisticsRoute"),
  staticData: {
    title: { titleKey: "nav.statistics", titleNs: "common" },
  },
})
