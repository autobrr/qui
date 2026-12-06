/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AUTOMATIONS_NAV_GROUPS, DEFAULT_AUTOMATIONS_TAB, type AutomationsTab } from "@/components/automations/tabs"
import { getRouteApi } from "@tanstack/react-router"
import { OrphanScanNavStatus, ReannounceNavStatus } from "@/components/automations/AutomationsNavStatus"
import { WorkflowsNavStatus } from "@/components/automations/WorkflowsNavStatus"
import { OrphanScanOverview } from "@/components/instances/preferences/OrphanScanOverview"
import { OrphanScanSettingsDialog } from "@/components/instances/preferences/OrphanScanSettingsDialog"
import { ReannounceOverview } from "@/components/instances/preferences/ReannounceOverview"
import { reannounceActivityQueryOptions } from "@/lib/reannounce-activity"
import { ReannounceSettingsDialog } from "@/components/instances/preferences/ReannounceSettingsDialog"
import { WorkflowsOverview } from "@/components/instances/preferences/WorkflowsOverview"
import { SectionedPage, type SectionNavGroup } from "@/components/layout/SectionedPage"
import { useInstances } from "@/hooks/useInstances"
import { prefetchWorkflows } from "@/lib/workflow-scope"
import { useQueryClient } from "@tanstack/react-query"
import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

const NAV_STATUS: Record<AutomationsTab, ReactNode> = {
  workflows: <WorkflowsNavStatus />,
  reannounce: <ReannounceNavStatus />,
  "orphan-scan": <OrphanScanNavStatus />,
}

interface AutomationsProps {
  activeTab: AutomationsTab | undefined
  onTabChange: (tab: AutomationsTab | undefined, options: { replace: boolean }) => void
}

export function Automations({ activeTab, onTabChange }: AutomationsProps) {
  const { t } = useTranslation("automations")
  const { instances } = useInstances()
  const queryClient = useQueryClient()
  const [configureInstanceId, setConfigureInstanceId] = useState<number | null>(null)
  const [configureOrphanScanId, setConfigureOrphanScanId] = useState<number | null>(null)
  const navGroups: SectionNavGroup<AutomationsTab>[] = AUTOMATIONS_NAV_GROUPS.map(group => ({
    sections: group.tabs.map(entry => ({
      value: entry.tab,
      label: t(entry.labelKey),
      status: NAV_STATUS[entry.tab],
    })),
  }))

  const configureReannounceInstance = instances?.find((inst) => inst.id === configureInstanceId)
  const configureOrphanScanInstance = instances?.find((inst) => inst.id === configureOrphanScanId)

  return (
    <>
      <SectionedPage
        title={t("page.title")}
        description={t("common:pages.automations.description")}
        notice={instances && instances.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t("page.noInstances")}
          </p>
        )}
        groups={navGroups}
        section={activeTab}
        defaultSection={DEFAULT_AUTOMATIONS_TAB}
        onSectionChange={onTabChange}
        onSectionIntent={(section) => {
          const active = (instances ?? []).filter(instance => instance.isActive)
          if (section === "workflows") prefetchWorkflows(queryClient, active.map(instance => instance.id))
          if (section === "reannounce") {
            active.filter(instance => instance.reannounceSettings?.enabled).forEach(instance => void queryClient.prefetchQuery(reannounceActivityQueryOptions(instance.id)))
          }
        }}
      >
        {(tab) => (
          <>
            {tab === "workflows" && <WorkflowsOverview />}
            {tab === "reannounce" && <ReannounceOverview onConfigureInstance={setConfigureInstanceId} />}
            {tab === "orphan-scan" && <OrphanScanOverview onConfigureInstance={setConfigureOrphanScanId} />}
          </>
        )}
      </SectionedPage>

      <ReannounceSettingsDialog
        open={configureInstanceId !== null}
        onOpenChange={(open) => !open && setConfigureInstanceId(null)}
        instanceId={configureInstanceId!}
        instanceName={configureReannounceInstance?.name}
      />

      <OrphanScanSettingsDialog
        open={configureOrphanScanId !== null}
        onOpenChange={(open) => !open && setConfigureOrphanScanId(null)}
        instanceId={configureOrphanScanId!}
        instanceName={configureOrphanScanInstance?.name}
        isRemote={configureOrphanScanInstance?.filesystemMode === "remote"}
        hasIdentity={configureOrphanScanInstance?.capabilities.identity}
      />
    </>
  )
}

export function AutomationsRoute() {
  const route = getRouteApi("/_authenticated/automations")
  const search = route.useSearch()
  const navigate = route.useNavigate()

  const handleTabChange = (tab: AutomationsTab | undefined, { replace }: { replace: boolean }) => {
    navigate({
      search: { tab },
      replace,
    })
  }

  return (
    <Automations
      activeTab={search.tab}
      onTabChange={handleTabChange}
    />
  )
}
