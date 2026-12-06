/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AUTOMATIONS_NAV_GROUPS, DEFAULT_AUTOMATIONS_TAB } from "@/components/automations/tabs"
import { CROSS_SEED_NAV_GROUPS, DEFAULT_CROSS_SEED_TAB } from "@/components/cross-seed/tabs"
import { InstanceLoading } from "@/components/layout/InstanceRouteStates"
import { PanelPlaceholder, PendingPage, PendingStatus, SectionedPagePending } from "@/components/layout/PagePending"
import { FeedsPlaceholder, InstanceControlsPlaceholder, RulesPlaceholder, ToolbarPlaceholder } from "@/components/rss/RSSPlaceholder"
import { DEFAULT_SETTINGS_TAB, SETTINGS_NAV_GROUPS } from "@/components/settings/tabs"
import { StatisticsDescriptionPlaceholder, StatisticsPlaceholder, StatisticsToolbarPlaceholder } from "@/components/statistics/StatisticsPlaceholder"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { DEFAULT_TRANSFERS_TAB, TRANSFERS_NAV_GROUPS } from "@/components/transfers/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import { useSearch } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

export function SettingsPending() {
  const { t } = useTranslation("common")
  return <SectionedPagePending groups={SETTINGS_NAV_GROUPS} defaultSection={DEFAULT_SETTINGS_TAB} description={t("pages.settings.description")} />
}

export function CrossSeedPending() {
  const { t } = useTranslation("common")
  return <SectionedPagePending groups={CROSS_SEED_NAV_GROUPS} defaultSection={DEFAULT_CROSS_SEED_TAB} description={t("pages.crossSeed.description")} />
}

export function AutomationsPending() {
  const { t } = useTranslation("common")
  return <SectionedPagePending shape="list" groups={AUTOMATIONS_NAV_GROUPS} defaultSection={DEFAULT_AUTOMATIONS_TAB} description={t("pages.automations.description")} />
}

export function TransfersPending() {
  const { t } = useTranslation("common")
  return <SectionedPagePending shape="list" groups={TRANSFERS_NAV_GROUPS} defaultSection={DEFAULT_TRANSFERS_TAB} description={t("pages.transfers.description")} badge={<BetaBadge />} />
}

export function SearchPending() {
  const { t } = useTranslation("common")
  return <PendingPage title={t("pages.search.title")} description={t("pages.search.description")} />
}

export function BackupsPending() {
  const { t } = useTranslation("common")
  return (
    <PendingPage description={t("pages.backups.description")} controls={<Skeleton className="h-9 w-32 shrink-0" />}>
      <PanelPlaceholder fields={4} />
      <PanelPlaceholder shape="table" />
    </PendingPage>
  )
}

export function StatisticsPending() {
  return (
    <PendingPage description={<StatisticsDescriptionPlaceholder />} toolbar={<StatisticsToolbarPlaceholder />}>
      <StatisticsPlaceholder texts={false} />
    </PendingPage>
  )
}

export function RssPending() {
  const { t } = useTranslation("common")
  const tab = useSearch({ strict: false, select: (search) => search.tab === "rules" ? "rules" : "feeds" })
  return (
    <PendingPage fill description={t("pages.rss.description")} controls={<InstanceControlsPlaceholder />}>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <Skeleton className="h-9 w-41" />
          <ToolbarPlaceholder tab={tab} />
        </div>
        <div className="min-h-0 flex-1">{tab === "rules" ? <RulesPlaceholder /> : <FeedsPlaceholder />}</div>
      </div>
    </PendingPage>
  )
}

export function InstancePending() {
  return (
    <PendingStatus>
      <InstanceLoading />
    </PendingStatus>
  )
}
