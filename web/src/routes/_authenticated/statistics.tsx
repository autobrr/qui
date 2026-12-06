/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { StatisticsPending } from "@/components/layout/PendingPages"
import { lazyPage } from "@/lib/lazy-route"
import { warmWhenSignedIn } from "@/lib/query-client"
import { pickEnum } from "@/lib/search-params"
import { PERIOD_PRESETS, type PeriodPreset } from "@/lib/statistics"
import { warmStatistics } from "@/lib/statistics-queries"
import { createFileRoute } from "@tanstack/react-router"

function validateStatisticsSearch(search: Record<string, unknown>): { period?: PeriodPreset } {
  const period = pickEnum(search.period, PERIOD_PRESETS)
  return period === undefined ? {} : { period }
}

export const Route = createFileRoute("/_authenticated/statistics")({
  validateSearch: validateStatisticsSearch,
  loaderDeps: ({ search }) => ({ period: search.period }),
  loader: ({ context, deps }) => warmWhenSignedIn(context.queryClient, (client) => {
    void warmStatistics(client, deps.period)
  }),
  component: lazyPage(() => import("@/pages/Statistics"), "StatisticsRoute", ["statistics"]),
  pendingComponent: StatisticsPending,
  staticData: {
    title: { titleKey: "nav.statistics", titleNs: "common" },
  },
})
