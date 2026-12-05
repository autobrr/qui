/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { ChartPlaceholder, TablePlaceholder } from "@/components/kit/Placeholder"
import { Tile, TILE_GRID } from "@/components/statistics/Tile"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useTranslation } from "react-i18next"

export const CHART_HEIGHT = "h-[260px] sm:h-[300px] sideways:h-[220px]"

export function StatisticsDescriptionPlaceholder() {
  return <Skeleton className="block h-3.5 w-36" />
}

export function StatisticsToolbarPlaceholder() {
  return <Skeleton className="h-9 w-40 sm:w-[34rem]" />
}

export function StatisticsPlaceholder() {
  const { t } = useTranslation("statistics")
  return (
    <div aria-busy="true" className="@container space-y-4 sm:space-y-6">
      <div className={TILE_GRID}>
        <Tile label={t("tiles.uploaded")} loading />
        <Tile label={t("tiles.downloaded")} loading />
        <Tile label={t("tiles.ratio")} loading />
        <Tile label={t("tiles.crossSeed")} loading wide />
        <Tile label={t("tiles.unique")} loading wide />
      </div>
      <Card className="gap-4 py-4 sm:gap-6 sm:py-6">
        <CardHeader className="px-4 sm:px-6">
          <CardTitle>{t("chart.title")}</CardTitle>
          <Skeleton className="h-3.5 w-64" />
        </CardHeader>
        <CardContent className="px-4 sm:px-6">
          <ChartPlaceholder className={CHART_HEIGHT} />
        </CardContent>
      </Card>
      <div className="grid gap-4 sm:gap-6 @[118rem]:grid-cols-2">
        {[t("table.title"), t("topTorrents.title")].map(title => (
          <Card key={title} className="gap-0 overflow-hidden pt-4 pb-4 sm:pt-6">
            <CardHeader className="px-4 pb-4 sm:px-6">
              <CardTitle>{title}</CardTitle>
            </CardHeader>
            <TablePlaceholder className="border-t" />
          </Card>
        ))}
      </div>
    </div>
  )
}
