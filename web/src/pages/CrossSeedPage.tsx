/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AfterInjectionTab } from "@/components/cross-seed/AfterInjectionTab"
import { BlocklistTab } from "@/components/cross-seed/BlocklistTab"
import { CategoriesTab } from "@/components/cross-seed/CategoriesTab"
import { CompletionTab } from "@/components/cross-seed/CompletionTab"
import { DirScanTab } from "@/components/cross-seed/DirScanTab"
import { LibraryTab } from "@/components/cross-seed/LibraryTab"
import { MatchingTab } from "@/components/cross-seed/MatchingTab"
import { RssTab } from "@/components/cross-seed/RssTab"
import { SeasonPacksTab } from "@/components/cross-seed/SeasonPacksTab"
import { prefetchCrossSeedSection, useCrossSeedSectionStatus } from "@/components/cross-seed/SectionStatus"
import { CROSS_SEED_NAV_GROUPS, DEFAULT_CROSS_SEED_TAB, type CrossSeedTab } from "@/components/cross-seed/tabs"
import type { UnsavedHandle } from "@/components/cross-seed/unsaved"
import { WebhookTab } from "@/components/cross-seed/WebhookTab"
import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { Section } from "@/components/kit/Section"
import { SectionedPage, type SectionNavGroup } from "@/components/layout/SectionedPage"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useActivityStream } from "@/contexts/SyncStreamContext"
import { useActiveInstances, useCrossSeedSettings } from "@/hooks/useCrossSeedSettings"
import { useSitePickSources } from "@/lib/site-pick"
import { useQueryClient } from "@tanstack/react-query"
import { getRouteApi, Link, useBlocker } from "@tanstack/react-router"
import { AlertTriangle } from "lucide-react"
import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"

const sectionOf = (search: object): unknown => "tab" in search ? search.tab : undefined

interface CrossSeedPageProps {
  activeTab: CrossSeedTab | undefined
  onTabChange: (tab: CrossSeedTab | undefined, options: { replace: boolean }) => void
}

export function CrossSeedPage({ activeTab, onTabChange }: CrossSeedPageProps) {
  const { t } = useTranslation("crossseed")

  useActivityStream()

  const queryClient = useQueryClient()
  const settingsQuery = useCrossSeedSettings()
  const settings = settingsQuery.data
  const { instances } = useActiveInstances()
  const hasEnabledIndexers = useSitePickSources("rss").indexers.length > 0
  const sectionStatus = useCrossSeedSectionStatus(settings)
  const unsavedRef = useRef<UnsavedHandle>(null)
  const discardConfirmed = useRef(false)
  const [pendingLeave, setPendingLeave] = useState<{ leave: () => void } | null>(null)
  const pageLeave = useBlocker({
    shouldBlockFn: ({ current, next, action }) => {
      const confirmed = discardConfirmed.current
      discardConfirmed.current = false
      if (confirmed || !unsavedRef.current?.dirty()) return false
      return current.pathname !== next.pathname || sectionOf(current.search) !== sectionOf(next.search) || action === "BACK" || action === "FORWARD" || action === "GO"
    },
    withResolver: true,
    enableBeforeUnload: false,
  })
  const navGroups: SectionNavGroup<CrossSeedTab>[] = CROSS_SEED_NAV_GROUPS.map(group => ({
    label: "labelKey" in group ? t(group.labelKey) : undefined,
    sections: group.tabs.map(tab => ({ value: tab, label: t(`tabs.${tab}`), status: sectionStatus(tab) })),
  }))

  const confirmLeave = (leave: () => void) => {
    if (unsavedRef.current?.dirty()) setPendingLeave({ leave })
    else leave()
  }

  return (
    <SectionedPage
      title={t("pageTitle")}
      description={t("common:pages.crossSeed.description")}
      notice={!hasEnabledIndexers && (
        <Alert className="border-border rounded-xl bg-card [&>svg]:text-warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{t("indexersMissing.title")}</AlertTitle>
          <AlertDescription className="space-y-1">
            <p>{t("indexersMissing.description")}</p>
            <p>
              <Link to="/settings" search={{ tab: "indexers" }} className="font-medium text-primary underline-offset-4 hover:underline">
                {t("indexersMissing.manageLink")}
              </Link>{" "}
              {t("indexersMissing.linkSuffix")}
            </p>
          </AlertDescription>
        </Alert>
      )}
      groups={navGroups}
      section={activeTab}
      defaultSection={DEFAULT_CROSS_SEED_TAB}
      onSectionChange={onTabChange}
      confirmLeave={confirmLeave}
      onSectionIntent={(tab) => prefetchCrossSeedSection(queryClient, tab)}
    >
      {(tab) => (
        <>
          {settings ? (
            <>
              {tab === "rss" && <RssTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "webhook" && <WebhookTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "completion" && <CompletionTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "library" && <LibraryTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "season-packs" && <SeasonPacksTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "matching" && <MatchingTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "categories" && <CategoriesTab settings={settings} unsavedRef={unsavedRef} />}
              {tab === "after-injection" && <AfterInjectionTab settings={settings} unsavedRef={unsavedRef} />}
            </>
          ) : tab !== "directories" && tab !== "blocklist" && (
            <Section title={t(`tabs.${tab}`)} queries={[settingsQuery]} loadingShape="form" />
          )}
          {tab === "directories" && <DirScanTab instances={instances ?? []} />}
          {tab === "blocklist" && <BlocklistTab instances={instances ?? []} />}
          <ConfirmDialog
            open={pendingLeave !== null || pageLeave.status === "blocked"}
            onOpenChange={(open) => {
              if (open) return
              setPendingLeave(null)
              pageLeave.reset?.()
            }}
            title={t("form.discardTitle")}
            description={t("form.discardDescription")}
            confirmLabel={t("form.discard")}
            cancelLabel={t("form.keepEditing")}
            onConfirm={() => {
              if (!pendingLeave) return pageLeave.proceed?.()
              discardConfirmed.current = true
              pendingLeave.leave()
            }}
          />
        </>
      )}
    </SectionedPage>
  )
}

export function CrossSeedRoute() {
  const route = getRouteApi("/_authenticated/cross-seed")
  const search = route.useSearch()
  const navigate = route.useNavigate()

  const handleTabChange = (tab: CrossSeedTab | undefined, { replace }: { replace: boolean }) => {
    navigate({
      search: { tab },
      replace,
    })
  }

  return (
    <CrossSeedPage
      activeTab={search.tab}
      onTabChange={handleTabChange}
    />
  )
}
