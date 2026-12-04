/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertCircle, Rss } from "lucide-react"
import { useState, type Dispatch, type SetStateAction } from "react"
import { useTranslation } from "react-i18next"

import { ConfirmDialog } from "@/components/kit/ConfirmDialog"
import { EmptyTile } from "@/components/kit/EmptyTile"
import { AddTorrentDialog, type AddTorrentDropPayload } from "@/components/torrents/AddTorrentDialog"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useInstanceCapabilities } from "@/hooks/useInstanceCapabilities"
import { useMarkRSSAsRead, useMoveRSSItem, useRefreshRSSFeed, useRemoveRSSItem, useSetRSSFeedURL } from "@/hooks/useRSS"
import { formatRelativeTime } from "@/lib/dateTimeUtils"
import { countUnreadArticles, findFeedByPath, isInside, lastSegment, movedPath, renamedPath, unreadOf } from "@/lib/rss-tree"
import type { RSSItems } from "@/types"
import { ArticlesPanel } from "./ArticlesPanel"
import { FeedEditDialog, type FeedEdit } from "./FeedEditDialog"
import { FeedTree, type FeedTreeItem } from "./FeedTree"
import { FeedsPlaceholder } from "./RSSPlaceholder"
import { toastFailure } from "./rss-toast"

interface FeedsTabProps {
  instanceId: number
  feedsData: RSSItems | undefined
  feedsLoading: boolean
  feedsIsError: boolean
  feedsError: unknown
  onRetry: () => void
  onAddFeed: () => void
  selectedFeedPath?: string
  onFeedSelect: Dispatch<SetStateAction<string | undefined>>
}

export function FeedsTab({ instanceId, feedsData, feedsLoading, feedsIsError, feedsError, onRetry, onAddFeed, selectedFeedPath, onFeedSelect }: FeedsTabProps) {
  const { t } = useTranslation("rss")
  const removeItem = useRemoveRSSItem(instanceId)
  const refreshFeed = useRefreshRSSFeed(instanceId)
  const markAsRead = useMarkRSSAsRead(instanceId)
  const moveItem = useMoveRSSItem(instanceId)
  const setFeedURL = useSetRSSFeedURL(instanceId)
  const { data: capabilities } = useInstanceCapabilities(instanceId)
  const supportsSetRSSFeedURL = capabilities?.supportsSetRSSFeedURL ?? false

  const [edit, setEdit] = useState<FeedEdit | null>(null)
  const [removing, setRemoving] = useState<{ item: FeedTreeItem; open: boolean } | null>(null)
  const [addTorrentOpen, setAddTorrentOpen] = useState(false)
  const [addTorrentPayload, setAddTorrentPayload] = useState<AddTorrentDropPayload | null>(null)

  if (feedsLoading) return <FeedsPlaceholder />

  if (feedsIsError) {
    const message = feedsError instanceof Error ? feedsError.message : t("feeds.failedToLoadFeeds")
    return (
      <Card>
        <CardContent className="py-6">
          <Alert variant="destructive" className="flex items-center gap-3 [&>svg]:static [&>svg]:shrink-0 [&>svg~*]:pl-0">
            <AlertCircle className="size-4" />
            <div className="min-w-0 flex-1">
              <AlertTitle>{t("feeds.failedToLoadFeeds")}</AlertTitle>
              <AlertDescription className="break-words">{message}</AlertDescription>
            </div>
            <Button size="sm" variant="outline" className="shrink-0" onClick={onRetry}>
              {t("feeds.retry")}
            </Button>
          </Alert>
        </CardContent>
      </Card>
    )
  }

  if (!feedsData || Object.keys(feedsData).length === 0) {
    return <EmptyTile title={t("feeds.emptyTitle")} description={t("feeds.emptyHint")} onAdd={onAddFeed} />
  }

  const selectedFeed = selectedFeedPath ? findFeedByPath(feedsData, selectedFeedPath) : null

  const refresh = (itemPath: string) => {
    refreshFeed.mutateAsync({ itemPath }).catch((error) => toastFailure(t("toast.failedToRefreshFeed"), error))
  }

  const confirmRemove = (item: FeedTreeItem) => {
    const previous = selectedFeedPath
    if (previous && isInside(previous, item.path)) onFeedSelect(undefined)
    removeItem.mutateAsync({ path: item.path }).catch((error) => {
      toastFailure(t(item.kind === "feed" ? "toast.failedToRemoveFeed" : "toast.failedToRemoveFolder"), error)
      if (previous && isInside(previous, item.path)) onFeedSelect((selected) => selected ?? previous)
    })
  }

  const submitEdit = (current: FeedEdit) => {
    const value = current.value.trim()
    setEdit({ ...current, open: false })
    const openAgain = () => setEdit((latest) => latest?.open ? latest : { ...current, open: true })
    if (current.kind === "url") {
      setFeedURL.mutateAsync({ path: current.path, url: value }).catch((error) => {
        toastFailure(t("toast.failedToUpdateUrl"), error)
        openAgain()
      })
      return
    }
    const destPath = renamedPath(current.path, value)
    const previous = selectedFeedPath
    if (previous && isInside(previous, current.path)) onFeedSelect(movedPath(previous, current.path, destPath))
    moveItem.mutateAsync({ itemPath: current.path, destPath }).catch((error) => {
      toastFailure(t("toast.failedToRenameFeed"), error)
      onFeedSelect((selected) => selected && movedPath(selected, destPath, current.path))
      openAgain()
    })
  }

  const openRename = (path: string) => {
    const name = lastSegment(path)
    setEdit({ kind: "rename", path, initial: name, value: name, open: true })
  }

  const openEditURL = (path: string, url: string) => setEdit({ kind: "url", path, initial: url, value: url, open: true })

  const markAllAsRead = (feedPath: string) => {
    markAsRead.mutateAsync({ itemPath: feedPath }).catch((error) => toastFailure(t("toast.failedToMarkAsRead"), error))
  }

  const unreadCount = countUnreadArticles(feedsData)
  const selectedFeedUnread = selectedFeed ? unreadOf(selectedFeed) : 0
  const updated = selectedFeed?.lastBuildDate ? formatRelativeTime(selectedFeed.lastBuildDate) : ""

  return (
    <div className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-[280px_1fr]">
      <Card className="flex min-h-0 flex-col">
        <CardHeader className="flex shrink-0 flex-row items-center justify-between space-y-0 py-0">
          <CardTitle className="text-sm font-medium">{t("feeds.title")}</CardTitle>
          {unreadCount > 0 && <span className="text-xs text-muted-foreground">{t("feeds.unread", { count: unreadCount })}</span>}
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-y-auto px-3 pt-0">
          <FeedTree
            items={feedsData}
            path=""
            selectedPath={selectedFeedPath}
            onSelect={onFeedSelect}
            onRemove={(item) => setRemoving({ item, open: true })}
            onRefresh={refresh}
            onRename={openRename}
            onEditURL={openEditURL}
            supportsEditURL={supportsSetRSSFeedURL}
          />
        </CardContent>
      </Card>

      <Card className="flex min-h-0 flex-col">
        <CardHeader className="flex shrink-0 flex-row items-center justify-between gap-3 space-y-0 py-0">
          <div className="min-w-0">
            <Tooltip disabled={!selectedFeed?.url}>
              <TooltipTrigger asChild>
                <CardTitle className="truncate text-sm font-medium">
                  {selectedFeed?.title || t("feeds.articles")}
                </CardTitle>
              </TooltipTrigger>
              <TooltipContent>{selectedFeed?.url}</TooltipContent>
            </Tooltip>
            {updated && <p className="truncate text-xs text-muted-foreground">{t("feeds.updated", { time: updated })}</p>}
          </div>
          {selectedFeed && selectedFeedPath && (
            <div className="flex shrink-0 items-center gap-3">
              {selectedFeedUnread > 0 && (
                <span className="text-xs text-muted-foreground">{t("feeds.unread", { count: selectedFeedUnread })}</span>
              )}
              <Button variant="outline" size="sm" disabled={selectedFeedUnread === 0} onClick={() => markAllAsRead(selectedFeedPath)}>
                {t("feeds.markAllAsRead")}
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col pt-0">
          {selectedFeed && selectedFeedPath ? (
            <ArticlesPanel
              instanceId={instanceId}
              feed={selectedFeed}
              feedPath={selectedFeedPath}
              onDownload={(torrentURL) => {
                setAddTorrentPayload({ type: "url", urls: [torrentURL] })
                setAddTorrentOpen(true)
              }}
              onRefresh={() => refresh(selectedFeedPath)}
              onEditURL={supportsSetRSSFeedURL && selectedFeed.url ? () => openEditURL(selectedFeedPath, selectedFeed.url) : undefined}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center text-muted-foreground">
              <Rss className="mb-3 size-8 opacity-50" />
              <p className="text-sm">{t("feeds.selectFeed")}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <FeedEditDialog edit={edit} onChange={setEdit} onSubmit={submitEdit} />

      {removing && (
        <ConfirmDialog
          open={removing.open}
          onOpenChange={(open) => setRemoving((prev) => prev && { ...prev, open })}
          title={removing.item.kind === "feed"
            ? t("removeDialog.feedTitle", { name: removing.item.name })
            : t("removeDialog.folderTitle", { name: removing.item.name, count: removing.item.feedCount })}
          description={t(removing.item.kind === "feed" ? "removeDialog.feedDescription" : "removeDialog.folderDescription")}
          confirmLabel={t(removing.item.kind === "feed" ? "removeDialog.confirmFeed" : "removeDialog.confirmFolder")}
          onConfirm={() => confirmRemove(removing.item)}
        />
      )}

      <AddTorrentDialog
        instanceId={instanceId}
        open={addTorrentOpen}
        onOpenChange={setAddTorrentOpen}
        dropPayload={addTorrentPayload}
        onDropPayloadConsumed={() => setAddTorrentPayload(null)}
      />
    </div>
  )
}
