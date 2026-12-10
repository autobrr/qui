/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRouteApi, useRouter } from "@tanstack/react-router"
import { DisplayProfilesSettings } from "@/components/display-profiles/DisplayProfilesSettings"
import { IndexersPage } from "@/components/indexers/IndexersPage"
import { ArrInstancesManager } from "@/components/settings/ArrInstancesManager"
import { ApiKeysManager } from "@/components/settings/ApiKeysManager"
import { ClientApiKeysManager } from "@/components/settings/ClientApiKeysManager"
import { ApplicationInfoPanel } from "@/components/settings/ApplicationSettings"
import { GazelleSettingsCard } from "@/components/settings/GazelleSettingsCard"
import { InstancesManager } from "@/components/settings/InstancesSettings"
import { KeyboardShortcutsSettings } from "@/components/settings/KeyboardShortcutsSettings"
import { prefetchSettingsSection } from "@/components/settings/settings-prefetch"
import { ShortcutsPrototype } from "@/components/settings/ShortcutsPrototype"
import { applicationInfoQuery } from "@/components/settings/settings-queries"
import { DEFAULT_SETTINGS_TAB, SETTINGS_NAV_GROUPS, type SettingsTab } from "@/components/settings/tabs"
import { SectionedPage, type SectionNavGroup } from "@/components/layout/SectionedPage"
import { ExternalProgramsManager } from "@/components/settings/ExternalProgramsManager"
import { LogSettingsPanel } from "@/components/settings/LogSettingsPanel"
import { McpSettings } from "@/components/settings/McpSettings"
import { NotificationsManager } from "@/components/settings/NotificationsManager"
import { TorznabSearchCachePanel } from "@/components/settings/SearchCacheSettings"
import { SecuritySettings } from "@/components/settings/SecuritySettings"
import { TimeLanguageSettings } from "@/components/settings/TimeLanguageSettings"
import { TrackerCustomizationsManager } from "@/components/settings/TrackerCustomizationsManager"
import { StatisticsSettingsCard } from "@/components/settings/StatisticsSettingsCard"
import { ShareSettingsForm } from "@/components/shares/ShareSettingsForm"
import { TransferDefaultsForm } from "@/components/transfers/TransferDefaultsForm"
import { LicenseManager } from "@/components/themes/LicenseManager.tsx"
import { ThemeSelector } from "@/components/themes/ThemeSelector"
import { Badge } from "@/components/ui/badge"
import { useInstances, useInstancesChecking } from "@/hooks/useInstances"
import { useLicenseDetails } from "@/hooks/useLicense"
import { api } from "@/lib/api"
import type { SettingsSearch } from "@/routes/_authenticated/settings"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"

interface SettingsProps {
  search: SettingsSearch
  onSearchChange: (search: SettingsSearch, options?: { replace: boolean }) => void
  tabHref?: (tab: SettingsTab) => string
}

function useSectionMarks(): Partial<Record<SettingsTab, ReactNode>> {
  const { t } = useTranslation("settings")
  const { data: update } = useQuery({ queryKey: ["latest-version"], queryFn: () => api.getLatestVersion(), enabled: false })
  const { instances } = useInstances()
  const checking = useInstancesChecking()
  const { data: licenses } = useLicenseDetails()
  const disconnected = instances?.filter(instance => instance.isActive && !instance.connected && !checking.has(instance.id)).length ?? 0

  return {
    application: update ? <Badge variant="info" size="sm">{t("nav.marks.update")}</Badge> : undefined,
    instances: disconnected > 0 ? <Badge variant="warning" size="sm">{t("nav.marks.disconnected", { count: disconnected })}</Badge> : undefined,
    themes: licenses?.some(license => license.status !== "active") ? <Badge variant="warning" size="sm">{t("nav.marks.license")}</Badge> : undefined,
  }
}

export function Settings({ search, onSearchChange, tabHref }: SettingsProps) {
  const { t } = useTranslation("settings")
  const queryClient = useQueryClient()
  const marks = useSectionMarks()
  const navGroups: SectionNavGroup<SettingsTab>[] = SETTINGS_NAV_GROUPS.map(group => ({
    label: "labelKey" in group ? t(group.labelKey) : undefined,
    sections: group.tabs.map(entry => ({ value: entry.tab, label: t(entry.labelKey), hint: t(entry.hintKey), status: marks[entry.tab] })),
  }))
  const appInfoQuery = useQuery(applicationInfoQuery)

  return (
    <SectionedPage
      title={t("title")}
      description={t("common:pages.settings.description")}
      groups={navGroups}
      section={search.tab}
      defaultSection={DEFAULT_SETTINGS_TAB}
      onSectionChange={(tab, options) => onSearchChange({ tab }, options)}
      onSectionIntent={(tab) => prefetchSettingsSection(queryClient, tab)}
      sectionHref={tabHref}
    >
      {(activeTab) => (
        <>
          {activeTab === "application" && (
            <ApplicationInfoPanel openWhatsNew={search.modal === "running-notes" ? "running" : search.modal === "whats-new" ? "newest" : undefined} onWhatsNewOpened={() => onSearchChange({ ...search, modal: undefined })} />
          )}

          {activeTab === "instances" && (
            <InstancesManager search={search} onSearchChange={onSearchChange} />
          )}

          {activeTab === "indexers" && (
            <>
              <IndexersPage />
              <GazelleSettingsCard />
            </>
          )}

          {activeTab === "trackers" && (
            <TrackerCustomizationsManager />
          )}

          {activeTab === "search-cache" && (
            <TorznabSearchCachePanel />
          )}

          {activeTab === "integrations" && (
            <ArrInstancesManager />
          )}

          {activeTab === "client-api" && (
            <ClientApiKeysManager />
          )}

          {activeTab === "api" && (
            <ApiKeysManager />
          )}

          {activeTab === "external-programs" && (
            <ExternalProgramsManager />
          )}

          {activeTab === "shares" && (
            <ShareSettingsForm />
          )}

          {activeTab === "transfers" && (
            <TransferDefaultsForm />
          )}

          {activeTab === "notifications" && (
            <NotificationsManager />
          )}

          {activeTab === "datetime" && (
            <TimeLanguageSettings />
          )}

          {activeTab === "display-profiles" && (
            <DisplayProfilesSettings />
          )}

          {activeTab === "keyboard-shortcuts" && search.variant === undefined && (
            <KeyboardShortcutsSettings />
          )}

          {activeTab === "keyboard-shortcuts" && search.variant !== undefined && (
            <ShortcutsPrototype
              variant={search.variant}
              onVariantChange={(variant) => onSearchChange({ tab: "keyboard-shortcuts", variant })}
            />
          )}

          {activeTab === "statistics" && (
            <StatisticsSettingsCard />
          )}

          {activeTab === "themes" && (
            <>
              <ThemeSelector openMenu={search.modal === "theme-menu"} onMenuOpened={() => onSearchChange({ ...search, modal: undefined })} />
              <div id="license-manager">
                <LicenseManager
                  checkoutStatus={search.checkout}
                  checkoutPaymentStatus={search.status}
                  onCheckoutConsumed={() => onSearchChange({ tab: "themes" })}
                />
              </div>
            </>
          )}

          {activeTab === "mcp" && (
            <McpSettings authMode={appInfoQuery.data?.authMode} onOpenApiKeys={() => onSearchChange({ tab: "api" })} />
          )}

          {activeTab === "security" && (
            <SecuritySettings />
          )}

          {activeTab === "logs" && (
            <LogSettingsPanel />
          )}
        </>
      )}
    </SectionedPage>
  )
}

export function SettingsRoute() {
  const route = getRouteApi("/_authenticated/settings")
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const router = useRouter()

  const handleSearchChange = (newSearch: SettingsSearch, options?: { replace: boolean }) => {
    navigate({
      search: newSearch,
      replace: options?.replace ?? true,
    })
  }

  const tabHref = (tab: SettingsTab) => router.history.createHref(router.buildLocation({ to: "/settings", search: { tab } }).publicHref)

  return <Settings search={search} onSearchChange={handleSearchChange} tabHref={tabHref} />
}
