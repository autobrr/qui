/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChartPlaceholder, FactsPlaceholder, TablePlaceholder } from "@/components/kit/Placeholder"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { themeArea } from "@/lib/theme-areas"

export function DashboardPlaceholder() {
  return (
    <div aria-busy="true" className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start">
      <Card {...themeArea("dashboard-card")} className="gap-0 overflow-hidden py-0 xl:col-start-1 xl:row-start-1">
        <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-4 lg:px-6">
          <div className="flex flex-wrap items-end gap-x-10 gap-y-2">
            {[0, 1].map(side => (
              <div key={side} className="space-y-1.5">
                <Skeleton className="h-9 w-36 lg:h-10" />
                <Skeleton className="h-3 w-40" />
              </div>
            ))}
          </div>
          <Skeleton className="h-9 w-24 lg:h-7" />
        </div>
        <ChartPlaceholder className="h-36 px-4 pb-3 lg:h-56 lg:px-6" />
      </Card>
      <Card {...themeArea("dashboard-card")} className="gap-3 py-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
        <Skeleton className="mx-4 h-4 w-24 lg:mx-6" />
        <FactsPlaceholder className="px-4 lg:px-6" />
      </Card>
      <Card {...themeArea("dashboard-card")} className="gap-0 overflow-hidden py-0 xl:col-start-1 xl:row-start-2">
        <TablePlaceholder rows={2} columns={5} />
      </Card>
    </div>
  )
}
