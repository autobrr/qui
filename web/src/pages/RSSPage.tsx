/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { getRouteApi } from "@tanstack/react-router"
import { AlertCircle, Folder, Plus, RefreshCw, Rss } from "lucide-react"
import { useState, type Dispatch, type SetStateAction } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { Page } from "@/components/layout/Page"
import { AddFeedDialog, AddFolderDialog } from "@/components/rss/FeedAddDialogs"
import { FeedsTab } from "@/components/rss/FeedsTab"
import { InstancePicker } from "@/components/rss/InstancePicker"
import { LiveBadge } from "@/components/rss/LiveBadge"
import { AddRuleDialog } from "@/components/rss/RuleDialogs"
import { RulesTab } from "@/components/rss/RulesTab"
import { FeedsPlaceholder, InstanceControlsPlaceholder, RulesPlaceholder, ToolbarPlaceholder } from "@/components/rss/RSSPlaceholder"
import { RSSTabsList } from "@/components/rss/RSSTabsList"
import { toastFailure } from "@/components/rss/rss-toast"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useInstanceMetadata } from "@/hooks/useInstanceMetadata"
import { useInstancePreferences } from "@/hooks/useInstancePreferences"
import { useInstances } from "@/hooks/useInstances"
import { resolveInstanceSelection, usePersistedInstanceSelection } from "@/hooks/usePersistedInstanceSelection"
import { useRSSPreferences } from "@/hooks/usePreferenceValues"
import { useRefreshRSSFeed, useReprocessRSSRules, useRSSFeeds, useRSSRules } from "@/hooks/useRSS"
import { countUnreadArticles } from "@/lib/rss-tree"
import type { InstanceResponse } from "@/types"

interface RSSPageProps {
  activeTab: "feeds" | "rules"
  selectedFeedPath?: string
  selectedRuleName?: string
  onTabChange: (tab: "feeds" | "rules") => void
  onFeedSelect: Dispatch<SetStateAction<string | undefined>>
  onRuleSelect: (ruleName: string | undefined) => void
}

export function RSSPage(props: RSSPageProps) {
  const { t } = useTranslation("rss")
  const { instances, isLoading: instancesLoading } = useInstances()
  const [savedInstanceId, setSelectedInstanceId] = usePersistedInstanceSelection("rss")
  const [shownInstanceId, setShownInstanceId] = useState<number>()
  const savedExists = !instances || instances.some((instance) => instance.id === savedInstanceId)
  const resolvedInstanceId = resolveInstanceSelection(instances, savedExists ? savedInstanceId : shownInstanceId)
  if (resolvedInstanceId !== shownInstanceId) setShownInstanceId(resolvedInstanceId)
  const instanceId = resolvedInstanceId ?? 0
  const { activeTab, onTabChange } = props

  const pickTab = (value: string) => onTabChange(value === "rules" ? "rules" : "feeds")

  if (instancesLoading) {
    return (
      <Page fill title={t("pageTitle")} description={t("common:pages.rss.description")} controls={<InstanceControlsPlaceholder />}>
        <Tabs value={activeTab} onValueChange={pickTab} className="flex min-h-0 flex-1 flex-col">
          <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-2">
            <RSSTabsList unread={0} rulesOn={0} rulesTotal={0} />
            <ToolbarPlaceholder tab={activeTab} />
          </div>
          <TabsContent value="feeds" className="mt-0 min-h-0 flex-1">
            <FeedsPlaceholder />
          </TabsContent>
          <TabsContent value="rules" className="mt-0 min-h-0 flex-1">
            <RulesPlaceholder />
          </TabsContent>
        </Tabs>
      </Page>
    )
  }

  if (!instances || instances.length === 0) {
    return (
      <Page title={t("pageTitle")} description={t("common:pages.rss.description")}>
        <div className="flex justify-center">
          <Card className="w-full max-w-md">
            <CardHeader className="text-center">
              <Rss className="mx-auto mb-2 size-12 text-muted-foreground" />
              <CardTitle>{t("noInstances.title")}</CardTitle>
              <CardDescription>{t("noInstances.description")}</CardDescription>
            </CardHeader>
          </Card>
        </div>
      </Page>
    )
  }

  return <RSSInstancePage key={instanceId} {...props} instances={instances} instanceId={instanceId} onPick={setSelectedInstanceId} />
}

interface RSSInstancePageProps extends RSSPageProps {
  instances: readonly InstanceResponse[]
  instanceId: number
  onPick: (instanceId: number) => void
}

function RSSInstancePage({
  activeTab,
  selectedFeedPath,
  selectedRuleName,
  onTabChange,
  onFeedSelect,
  onRuleSelect,
  instances,
  instanceId,
  onPick,
}: RSSInstancePageProps) {
  const { t } = useTranslation("rss")
  const feeds = useRSSFeeds(instanceId, { enabled: instanceId > 0 })
  const rules = useRSSRules(instanceId, { enabled: instanceId > 0 })
  const { updatePreferences, isUpdating: isUpdatingPreferences } = useInstancePreferences(instanceId, {
    enabled: instanceId > 0,
  })
  const rssPreferences = useRSSPreferences(instanceId, { enabled: instanceId > 0 })
  const { data: metadata } = useInstanceMetadata(instanceId)
  const reprocessRules = useReprocessRSSRules(instanceId)
  const refreshAllFeeds = useRefreshRSSFeed(instanceId)

  const [addFeedOpen, setAddFeedOpen] = useState(false)
  const [addFolderOpen, setAddFolderOpen] = useState(false)
  const [addRuleOpen, setAddRuleOpen] = useState(false)

  const pickTab = (value: string) => onTabChange(value === "rules" ? "rules" : "feeds")

  const feedsData = feeds.data
  const rulesData = rules.data
  const isRSSProcessingEnabled = rssPreferences.processingEnabled
  const isRSSAutoDownloadingEnabled = rssPreferences.autoDownloadingEnabled
  const categories = metadata?.categories ?? {}
  const tags = metadata?.tags ?? []
  const unread = feedsData ? countUnreadArticles(feedsData) : 0
  const ruleList = Object.values(rulesData ?? {})
  const rulesOn = ruleList.filter((rule) => rule.enabled).length

  return (
    <Page
      fill
      title={t("pageTitle")}
      description={t("common:pages.rss.description")}
      controls={<InstancePicker instances={instances} instanceId={instanceId} onPick={onPick} />}
    >

      {!isRSSProcessingEnabled && (
        <Alert variant="destructive" className="mb-4 flex items-center gap-3 [&>svg]:static [&>svg]:shrink-0 [&>svg~*]:pl-0">
          <AlertCircle className="h-4 w-4" />
          <span className="flex-1 text-sm">
            {t("warnings.processingDisabled")}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 !px-3"
            onClick={() => {
              updatePreferences({ rss_processing_enabled: true }).then(
                () => toast.success(t("toast.rssProcessingEnabled")),
                () => toast.error(t("toast.failedToEnableProcessing"))
              )
            }}
            pending={isUpdatingPreferences}
          >
            {t("warnings.enableRss")}
          </Button>
        </Alert>
      )}

      {isRSSProcessingEnabled && !isRSSAutoDownloadingEnabled && (
        <Alert variant="warning" className="mb-4 flex items-center gap-3 [&>svg]:static [&>svg]:shrink-0 [&>svg~*]:pl-0">
          <AlertCircle className="h-4 w-4" />
          <span className="flex-1 text-sm">
            {t("warnings.autoDownloadDisabled")}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 !px-3"
            onClick={() => {
              updatePreferences({ rss_auto_downloading_enabled: true }).then(
                () => toast.success(t("toast.rssAutoDownloadEnabled")),
                () => toast.error(t("toast.failedToEnableAutoDownload"))
              )
            }}
            pending={isUpdatingPreferences}
          >
            {t("warnings.enableAutoDownload")}
          </Button>
        </Alert>
      )}

      <Tabs value={activeTab} onValueChange={pickTab} className="flex min-h-0 flex-1 flex-col">
        <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-2">
          <RSSTabsList unread={unread} rulesOn={rulesOn} rulesTotal={ruleList.length} />

          {activeTab === "feeds" && (
            <div className="flex flex-wrap items-center gap-2 max-sm:contents">
              {feeds.sseStatus !== "disabled" && isRSSProcessingEnabled && feedsData && Object.keys(feedsData).length > 0 && (
                <LiveBadge status={feeds.sseStatus} attempt={feeds.sseReconnectAttempt} onReconnect={feeds.reconnect} />
              )}
              <div className="flex flex-wrap items-center gap-2 max-sm:basis-full">
                <Button
                  variant="outline"
                  size="sm"
                  pending={refreshAllFeeds.isPending}
                  onClick={() => {
                    refreshAllFeeds.mutate({ itemPath: "" }, {
                      onError: (error) => toastFailure(t("toast.failedToRefreshFeeds"), error),
                    })
                  }}
                >
                  <RefreshCw />
                  {t("feeds.refreshAll")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAddFolderOpen(true)}>
                  <Folder />
                  {t("addFolderDialog.title")}
                </Button>
                <Button size="sm" onClick={() => setAddFeedOpen(true)}>
                  <Plus />
                  {t("addFeedDialog.addFeed")}
                </Button>
              </div>
            </div>
          )}

          {activeTab === "rules" && (
            <div className="flex items-center gap-2 max-sm:basis-full">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="outline"
                    pending={reprocessRules.isPending}
                    onClick={() => {
                      reprocessRules.mutate(undefined, {
                        onSuccess: () => toast.success(t("toast.rulesReprocessed")),
                        onError: (error) => toastFailure(t("toast.failedToReprocessRules"), error),
                      })
                    }}
                  >
                    <RefreshCw />
                    {t("rules.reprocess")}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  <p>{t("rules.reprocessTooltip")}</p>
                </TooltipContent>
              </Tooltip>
              <Button size="sm" onClick={() => setAddRuleOpen(true)}>
                <Plus />
                {t("rules.addRule")}
              </Button>
            </div>
          )}
        </div>

        <TabsContent value="feeds" className="mt-0 min-h-0 flex-1">
          <FeedsTab
            instanceId={instanceId}
            feedsData={feedsData}
            feedsLoading={feeds.isLoading}
            feedsIsError={feeds.isError}
            feedsError={feeds.error}
            onRetry={() => void feeds.refetch()}
            onAddFeed={() => setAddFeedOpen(true)}
            selectedFeedPath={selectedFeedPath}
            onFeedSelect={onFeedSelect}
          />
        </TabsContent>

        <TabsContent value="rules" className="mt-0 min-h-0 flex-1">
          <RulesTab
            instanceId={instanceId}
            rulesData={rulesData}
            rulesLoading={rules.isLoading}
            rulesIsError={rules.isError}
            rulesError={rules.error}
            onRetry={() => void rules.refetch()}
            onAddRule={() => setAddRuleOpen(true)}
            selectedRuleName={selectedRuleName}
            onRuleSelect={onRuleSelect}
            feedsData={feedsData}
            categories={categories}
            tags={tags}
          />
        </TabsContent>
      </Tabs>

      <AddFeedDialog instanceId={instanceId} open={addFeedOpen} onOpenChange={setAddFeedOpen} feedsData={feedsData} />
      <AddFolderDialog instanceId={instanceId} open={addFolderOpen} onOpenChange={setAddFolderOpen} />
      <AddRuleDialog
        instanceId={instanceId}
        open={addRuleOpen}
        onOpenChange={setAddRuleOpen}
        feedsData={feedsData}
        categories={categories}
        tags={tags}
      />
    </Page>
  )
}

export function RSSRoute() {
  const route = getRouteApi("/_authenticated/rss")
  const search = route.useSearch()
  const navigate = route.useNavigate()

  const handleTabChange = (tab: "feeds" | "rules") => {
    navigate({
      search: (prev) => ({ ...prev, tab }),
      replace: true,
    })
  }

  const handleFeedSelect: Dispatch<SetStateAction<string | undefined>> = (feedPath) => {
    navigate({
      search: (prev) => ({ ...prev, feedPath: typeof feedPath === "function" ? feedPath(prev.feedPath) : feedPath }),
      replace: true,
    })
  }

  const handleRuleSelect = (ruleName: string | undefined) => {
    navigate({
      search: (prev) => ({ ...prev, ruleName }),
      replace: true,
    })
  }

  return (
    <RSSPage
      activeTab={search.tab ?? "feeds"}
      selectedFeedPath={search.feedPath}
      selectedRuleName={search.ruleName}
      onTabChange={handleTabChange}
      onFeedSelect={handleFeedSelect}
      onRuleSelect={handleRuleSelect}
    />
  )
}
