/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertCircle, Link, RefreshCw, Rss, Search } from "lucide-react"
import { useCallback, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useVirtualizer } from "@tanstack/react-virtual"

import { ListFilter } from "@/components/kit/ListFilter"
import { useListFilter } from "@/components/kit/use-list-filter"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useDateTimeFormatters } from "@/hooks/useDateTimeFormatters"
import { useMarkRSSAsRead } from "@/hooks/useRSS"
import { unreadOf } from "@/lib/rss-tree"
import type { RSSFeed } from "@/types"
import { ArticleRow } from "./ArticleRow"
import { toastFailure } from "./rss-toast"
import { sortArticles } from "./strip-html"

const ARTICLE_FILTERS = ["unread", "read"] as const

interface ArticlesPanelProps {
  instanceId: number
  feed: RSSFeed
  feedPath: string
  onDownload: (torrentURL: string) => void
  onRefresh?: () => void
  onEditURL?: () => void
}

export function ArticlesPanel({ instanceId, feed, feedPath, onDownload, onRefresh, onEditURL }: ArticlesPanelProps) {
  const { t } = useTranslation("rss")
  const { formatDate } = useDateTimeFormatters()
  const markAsRead = useMarkRSSAsRead(instanceId)
  const [search, setSearch] = useState("")
  const shown = useListFilter("rss-articles", ARTICLE_FILTERS)
  const articleListRef = useRef<HTMLDivElement>(null)

  const sortedArticles = useMemo(() => sortArticles(feed.articles ?? []), [feed.articles])

  const filteredArticles = useMemo(() => {
    const term = search.trim().toLowerCase()
    return sortedArticles.filter((article) =>
      (shown.value !== "unread" || !article.isRead) &&
      (shown.value !== "read" || article.isRead) &&
      (!term || article.title?.toLowerCase().includes(term) || article.description?.toLowerCase().includes(term))
    )
  }, [sortedArticles, search, shown.value])

  const articleVirtualizer = useVirtualizer({
    count: filteredArticles.length,
    getScrollElement: () => articleListRef.current,
    estimateSize: () => 56,
    overscan: 10,
    getItemKey: useCallback(
      (index: number) => filteredArticles[index]?.id ?? index,
      [filteredArticles]
    ),
  })

  const handleMarkAsRead = (articleId: string) => {
    markAsRead.mutate({ itemPath: feedPath, articleId }, {
      onError: (error) => toastFailure(t("toast.failedToMarkSingleAsRead"), error),
    })
  }

  const errorAlert = feed.hasError && (
    <Alert variant="destructive" className="mb-2">
      <AlertCircle />
      <AlertDescription>
        <p>{t("feeds.fetchFailed")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {onRefresh && (
            <Button size="sm" variant="outline" onClick={onRefresh}>
              <RefreshCw />
              {t("feeds.refresh")}
            </Button>
          )}
          {onEditURL && (
            <Button size="sm" variant="outline" onClick={onEditURL}>
              <Link />
              {t("feeds.editUrl")}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )

  if (sortedArticles.length === 0) {
    return (
      <div className="flex h-full flex-col">
        {errorAlert}
        <div className="flex flex-1 flex-col items-center justify-center text-muted-foreground">
          <Rss className="mb-3 size-8 opacity-50" />
          <p className="text-sm">{t("feeds.noArticles")}</p>
        </div>
      </div>
    )
  }

  const unread = unreadOf(feed)

  return (
    <div className="flex h-full min-h-0 flex-col">
      {errorAlert}
      <div className="mb-2">
        <ListFilter
          filter={shown}
          label={t("feeds.showArticles")}
          options={[
            { value: "unread", label: t("feeds.unreadFilter"), count: unread },
            { value: "read", label: t("feeds.readFilter"), count: sortedArticles.length - unread },
          ]}
        >
          <div className="relative min-w-40 flex-1">
            <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={t("feeds.searchArticles")}
              aria-label={t("feeds.searchArticles")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 pl-8"
            />
          </div>
        </ListFilter>
      </div>
      <div ref={articleListRef} className="min-h-0 overflow-y-auto contain-paint max-lg:max-h-[70dvh] lg:flex-1">
        {filteredArticles.length === 0 ? (
          <div className="flex h-32 flex-col items-center justify-center text-muted-foreground">
            <p className="text-sm">{shown.value === "unread" && !search.trim() ? t("feeds.allRead") : t("feeds.noMatchingArticles")}</p>
          </div>
        ) : (
          <div className="relative pr-1" style={{ height: `${articleVirtualizer.getTotalSize()}px` }}>
            {articleVirtualizer.getVirtualItems().map((virtualRow) => {
              const article = filteredArticles[virtualRow.index]
              if (!article) return null

              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={articleVirtualizer.measureElement}
                  className="pb-1"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                    contain: "layout style",
                  }}
                >
                  <ArticleRow
                    article={article}
                    formatDate={formatDate}
                    onMarkAsRead={() => handleMarkAsRead(article.id)}
                    onDownload={onDownload}
                  />
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
