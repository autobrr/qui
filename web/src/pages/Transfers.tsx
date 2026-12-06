/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRouteApi } from "@tanstack/react-router"
import { useListFilter } from "@/components/kit/use-list-filter"
import { SectionedPage, type SectionNavGroup } from "@/components/layout/SectionedPage"
import { SharesTab } from "@/components/shares/SharesTab"
import { BetaBadge } from "@/components/transfers/BetaBadge"
import { DEFAULT_TRANSFERS_TAB, TRANSFERS_NAV_GROUPS, type TransfersTab as TransfersSection } from "@/components/transfers/tabs"
import { TRANSFER_STATUSES } from "@/components/transfers/transfer-cache"
import { TransfersTab } from "@/components/transfers/TransfersTab"
import { Badge } from "@/components/ui/badge"
import { useRunningShares, useRunningTransfers } from "@/hooks/useTransferQueue"
import { listShares, sharesQueryKey } from "@/lib/shares-api"
import { transferListQuery } from "@/lib/transfers-api"
import { useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"

interface TransfersPageProps {
  activeTab: TransfersSection | undefined
  onTabChange: (tab: TransfersSection | undefined, options: { replace: boolean }) => void
}

export function TransfersPage({ activeTab, onTabChange }: TransfersPageProps) {
  const { t } = useTranslation("transfers")
  const queryClient = useQueryClient()
  const status = useListFilter("transfers", TRANSFER_STATUSES)
  const running: Record<TransfersSection, number> = { transfers: useRunningTransfers(), shares: useRunningShares() }
  const navGroups: SectionNavGroup<TransfersSection>[] = TRANSFERS_NAV_GROUPS.map(group => ({
    sections: group.tabs.map(entry => ({
      value: entry.tab,
      label: t(entry.labelKey),
      status: running[entry.tab] > 0 ? <Badge variant="info" size="sm">{t("tabs.running", { count: running[entry.tab] })}</Badge> : undefined,
    })),
  }))
  const prefetch = (section: TransfersSection) => {
    if (section === "transfers") void queryClient.prefetchQuery(transferListQuery(status.value, 0))
    else void queryClient.prefetchQuery({ queryKey: sharesQueryKey, queryFn: listShares })
  }

  return (
    <SectionedPage
      title={t("page.title")}
      description={t("common:pages.transfers.description")}
      badge={<BetaBadge />}
      groups={navGroups}
      section={activeTab}
      defaultSection={DEFAULT_TRANSFERS_TAB}
      onSectionChange={onTabChange}
      onSectionIntent={prefetch}
    >
      {(tab) => (
        <>
          {tab === "transfers" && <TransfersTab />}
          {tab === "shares" && <SharesTab />}
        </>
      )}
    </SectionedPage>
  )
}

export function TransfersRoute() {
  const route = getRouteApi("/_authenticated/transfers")
  const search = route.useSearch()
  const navigate = route.useNavigate()

  const handleTabChange = (tab: TransfersSection | undefined, { replace }: { replace: boolean }) => {
    navigate({
      search: { tab },
      replace,
    })
  }

  return <TransfersPage activeTab={search.tab} onTabChange={handleTabChange} />
}
