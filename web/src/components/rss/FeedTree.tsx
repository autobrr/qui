/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AlertCircle, ChevronRight, ExternalLink, Folder, Link, Loader2, MoreHorizontal, Pencil, RefreshCw, Rss, Trash2 } from "lucide-react"
import { useId, useState, type KeyboardEvent, type ReactNode } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { TruncatedText } from "@/components/ui/truncated-text"
import { ancestorPaths, countFeeds, countUnreadArticles, joinPath, unreadOf } from "@/lib/rss-tree"
import { cn } from "@/lib/utils"
import type { RSSFeed, RSSItems } from "@/types"
import { isRSSFeed } from "@/types"

export type FeedTreeItem = { path: string; name: string } & ({ kind: "feed"; feed: RSSFeed } | { kind: "folder"; feedCount: number })

interface FeedTreeProps {
  items: RSSItems
  path: string
  selectedPath?: string
  onSelect: (path: string | undefined) => void
  onRemove: (item: FeedTreeItem) => void
  onRefresh: (path: string) => void
  onRename: (path: string) => void
  onEditURL: (path: string, currentURL: string) => void
  supportsEditURL: boolean
}

function withAncestorsOf(expanded: ReadonlySet<string>, path: string | undefined): ReadonlySet<string> {
  const missing = path ? ancestorPaths(path).filter((ancestor) => !expanded.has(ancestor)) : []
  return missing.length === 0 ? expanded : new Set([...expanded, ...missing])
}

export function FeedTree(props: FeedTreeProps) {
  const { items, path, selectedPath } = props
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => withAncestorsOf(new Set(), selectedPath))
  const [revealed, setRevealed] = useState(selectedPath)
  if (revealed !== selectedPath) {
    setRevealed(selectedPath)
    setExpanded((current) => withAncestorsOf(current, selectedPath))
  }

  const toggleFolder = (folderPath: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(folderPath)) next.add(folderPath)
      return next
    })
  }

  const entries = Object.entries(items).sort(([a], [b]) => a.localeCompare(b))

  return (
    <div className="space-y-0.5">
      {entries.map(([name, item]) => {
        const itemPath = joinPath(path, name)
        if (isRSSFeed(item)) {
          return <FeedRow key={itemPath} {...props} name={name} itemPath={itemPath} feed={item} />
        }
        const isExpanded = expanded.has(itemPath)
        return (
          <div key={itemPath}>
            <FolderRow {...props} name={name} itemPath={itemPath} folder={item} expanded={isExpanded} onToggle={() => toggleFolder(itemPath)} />
            {isExpanded && (
              <div className="ml-5">
                <FeedTree {...props} items={item} path={itemPath} />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

interface RowProps extends FeedTreeProps {
  name: string
  itemPath: string
}

function rowKeys(action: () => void) {
  return (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      action()
    }
  }
}

function CountHint({ count, label }: { count: number; label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap="only">
        <span className="text-xs tabular-nums text-muted-foreground">
          <span aria-hidden="true">{count}</span>
          <span className="sr-only">{label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function RowMenu({ nameId, children }: { nameId: string; children: ReactNode }) {
  const { t } = useTranslation("rss")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <Button variant="ghost" size="icon" className="size-6 shrink-0" aria-label={t("common:kit.moreActions")} aria-describedby={nameId}>
          <MoreHorizontal className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function FeedRow({ name, itemPath, feed, selectedPath, onSelect, onRemove, onRefresh, onRename, onEditURL, supportsEditURL }: RowProps & { feed: RSSFeed }) {
  const { t } = useTranslation("rss")
  const nameId = useId()
  const unreadCount = unreadOf(feed)
  const isSelected = selectedPath === itemPath

  return (
    <div
      className={cn("group flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 transition-colors", isSelected ? "bg-primary/10 text-primary" : "hover:bg-muted")}
      onClick={() => onSelect(itemPath)}
      role="button"
      tabIndex={0}
      aria-current={isSelected ? "page" : undefined}
      onKeyDown={rowKeys(() => onSelect(itemPath))}
    >
      <Rss className={cn("size-3.5 shrink-0", feed.hasError ? "text-destructive" : isSelected ? "text-primary" : "text-muted-foreground")} />
      <TruncatedText id={nameId} className={cn("flex-1 text-sm", unreadCount > 0 && "font-medium")} tooltipContent={feed.title && feed.title !== name ? feed.title : undefined}>
        {name}
      </TruncatedText>
      {feed.isLoading && <Loader2 aria-label={t("feeds.refreshing")} className="size-3 animate-spin text-muted-foreground" />}
      {feed.hasError && (
        <Tooltip>
          <TooltipTrigger asChild openOnTap="only">
            <span className="flex items-center">
              <AlertCircle aria-hidden="true" className="size-3.5 text-destructive" />
              <span className="sr-only">{t("feeds.fetchFailed")}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent>{t("feeds.fetchFailed")}</TooltipContent>
        </Tooltip>
      )}
      {unreadCount > 0 && <CountHint count={unreadCount} label={t("feeds.unread", { count: unreadCount })} />}
      <RowMenu nameId={nameId}>
        <DropdownMenuItem onClick={() => onRefresh(itemPath)}>
          <RefreshCw />
          {t("feeds.refresh")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onRename(itemPath)}>
          <Pencil />
          {t("feeds.rename")}
        </DropdownMenuItem>
        {supportsEditURL && feed.url && (
          <DropdownMenuItem onClick={() => onEditURL(itemPath, feed.url)}>
            <Link />
            {t("feeds.editUrl")}
          </DropdownMenuItem>
        )}
        {feed.url && (
          <DropdownMenuItem asChild>
            <a href={feed.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink />
              {t("feeds.openUrl")}
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onRemove({ kind: "feed", path: itemPath, name, feed })}>
          <Trash2 />
          {t("feeds.remove")}
        </DropdownMenuItem>
      </RowMenu>
    </div>
  )
}

function FolderRow({ name, itemPath, folder, expanded, onToggle, onRemove, onRename }: RowProps & { folder: RSSItems; expanded: boolean; onToggle: () => void }) {
  const { t } = useTranslation("rss")
  const nameId = useId()
  const feedCount = countFeeds(folder)
  const folderUnread = countUnreadArticles(folder)

  return (
    <div
      className="group flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 transition-colors hover:bg-muted"
      onClick={onToggle}
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      onKeyDown={rowKeys(onToggle)}
    >
      <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform duration-150", expanded && "rotate-90")} />
      <Folder className="size-3.5 text-muted-foreground" />
      <TruncatedText id={nameId} className="flex-1 text-sm font-medium">{name}</TruncatedText>
      {folderUnread > 0 ? (
        <CountHint count={folderUnread} label={t("feeds.unread", { count: folderUnread })} />
      ) : (
        <CountHint count={feedCount} label={t("feeds.feedCount", { count: feedCount })} />
      )}
      <RowMenu nameId={nameId}>
        <DropdownMenuItem onClick={() => onRename(itemPath)}>
          <Pencil />
          {t("feeds.rename")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onRemove({ kind: "folder", path: itemPath, name, feedCount })}>
          <Trash2 />
          {t("feeds.removeFolder")}
        </DropdownMenuItem>
      </RowMenu>
    </div>
  )
}
