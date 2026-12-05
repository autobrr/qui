/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { FileText, Rss } from "lucide-react"
import { useTranslation } from "react-i18next"

import { TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatCount } from "@/lib/utils"

interface RSSTabsListProps {
  unread: number
  rulesOn: number
  rulesTotal: number
}

export function RSSTabsList({ unread, rulesOn, rulesTotal }: RSSTabsListProps) {
  const { t } = useTranslation("rss")

  return (
    <TabsList>
      <TabsTrigger value="feeds" className="gap-2">
        <Rss className="size-4" />
        {t("tabs.feeds")}
        {unread > 0 && (
          <span className="tabular-nums text-muted-foreground">
            <span aria-hidden="true">{formatCount(unread)}</span>
            <span className="sr-only">{t("feeds.unread", { count: unread })}</span>
          </span>
        )}
      </TabsTrigger>
      <TabsTrigger value="rules" className="gap-2">
        <FileText className="size-4" />
        {t("tabs.rules")}
        {rulesTotal > 0 && (
          <span className="tabular-nums text-muted-foreground">{t("tabs.rulesOn", { on: formatCount(rulesOn), total: formatCount(rulesTotal) })}</span>
        )}
      </TabsTrigger>
    </TabsList>
  )
}
