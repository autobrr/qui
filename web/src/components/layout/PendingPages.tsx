/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AUTOMATIONS_NAV_GROUPS, DEFAULT_AUTOMATIONS_TAB } from "@/components/automations/tabs"
import { BackupsPlaceholder } from "@/components/backups/BackupsPlaceholder"
import { CROSS_SEED_NAV_GROUPS, DEFAULT_CROSS_SEED_TAB } from "@/components/cross-seed/tabs"
import { TextPlaceholder } from "@/components/kit/Placeholder"
import { InstanceLoading } from "@/components/layout/InstanceRouteStates"
import { PanelPlaceholder, PendingPage, PendingStatus, SectionedPagePending } from "@/components/layout/PagePending"
import { FeedsPlaceholder, InstanceControlsPlaceholder, RulesPlaceholder, ToolbarPlaceholder } from "@/components/rss/RSSPlaceholder"
import { DEFAULT_SETTINGS_TAB, SETTINGS_NAV_GROUPS } from "@/components/settings/tabs"
import { ShareSettingsPlaceholder, SharesPlaceholder } from "@/components/shares/SharesPlaceholder"
import { StatisticsDescriptionPlaceholder, StatisticsPlaceholder, StatisticsToolbarPlaceholder } from "@/components/statistics/StatisticsPlaceholder"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { DEFAULT_TRANSFERS_TAB, TRANSFERS_NAV_GROUPS } from "@/components/transfers/tabs"
import { TransfersPlaceholder } from "@/components/transfers/TransfersPlaceholder"
import { Skeleton } from "@/components/ui/skeleton"
import { useInstanceLayout } from "@/hooks/useInstanceLayout"
import { readCachedInstances } from "@/lib/boot-cache"
import { ALL_INSTANCES_ID } from "@/lib/instances"
import { useParams, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import { useTranslation } from "react-i18next"

export function SettingsPending() {
  const { t } = useTranslation("common")
  const shares = useSearch({ strict: false, select: (search) => search.tab === "shares" })
  return <SectionedPagePending groups={SETTINGS_NAV_GROUPS} defaultSection={DEFAULT_SETTINGS_TAB} description={t("pages.settings.description")} panel={shares ? <PanelPlaceholder description={<TextPlaceholder chunks={12} />}><ShareSettingsPlaceholder /></PanelPlaceholder> : undefined} />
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
  const shares = useSearch({ strict: false, select: (search) => search.tab === "shares" })
  const panel = (
    <PanelPlaceholder description={<TextPlaceholder chunks={shares ? 7 : 9} />}>
      {shares ? <SharesPlaceholder /> : <TransfersPlaceholder />}
    </PanelPlaceholder>
  )
  return <SectionedPagePending groups={TRANSFERS_NAV_GROUPS} defaultSection={DEFAULT_TRANSFERS_TAB} description={t("pages.transfers.description")} badge={<BetaBadge />} panel={panel} />
}

export function SearchPending() {
  const { t } = useTranslation("common")
  return <PendingPage title={t("pages.search.title")} description={t("pages.search.description")} />
}

export function BackupsPending() {
  const { t } = useTranslation("common")
  return (
    <PendingPage description={t("pages.backups.description")} controls={<Skeleton className="h-9 w-32 shrink-0" />}>
      <BackupsPlaceholder />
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
  const param = useParams({ strict: false, select: (params) => params.instanceId })
  const [instances] = useState(readCachedInstances)
  const instanceId = param === undefined ? ALL_INSTANCES_ID : Number.parseInt(param, 10)
  const shown = instanceId === ALL_INSTANCES_ID || instances?.some((instance) => instance.id === instanceId && instance.isActive) === true
  useInstanceLayout(Number.isFinite(instanceId) ? instanceId : null, shown)
  return (
    <PendingStatus>
      <InstanceLoading />
    </PendingStatus>
  )
}
