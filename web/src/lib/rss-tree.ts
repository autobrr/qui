/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import type { MarkRSSAsReadRequest, RSSFeed, RSSItems } from "@/types"
import { isRSSFeed } from "@/types"

const SEPARATOR = "\\"

export type FeedInfo = { url: string; title?: string }

export function joinPath(parent: string, name: string): string {
  return parent ? `${parent}${SEPARATOR}${name}` : name
}

export function lastSegment(path: string): string {
  const parts = path.split(SEPARATOR)
  return parts[parts.length - 1]
}

export function renamedPath(path: string, name: string): string {
  const parts = path.split(SEPARATOR)
  parts[parts.length - 1] = name
  return parts.join(SEPARATOR)
}

export function ancestorPaths(path: string): string[] {
  const parts = path.split(SEPARATOR)
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join(SEPARATOR))
}

export function isInside(path: string, ancestor: string): boolean {
  return ancestor === "" || path === ancestor || path.startsWith(ancestor + SEPARATOR)
}

export function movedPath(path: string, from: string, to: string): string {
  if (!isInside(path, from) || from === "") return path
  return to + path.slice(from.length)
}

export function findItem(items: RSSItems, path: string): RSSFeed | RSSItems | null {
  let current: RSSFeed | RSSItems = items
  for (const part of path.split(SEPARATOR)) {
    if (isRSSFeed(current)) return null
    const next: RSSFeed | RSSItems | undefined = current[part]
    if (!next) return null
    current = next
  }
  return current
}

export function findFeedByPath(items: RSSItems, path: string): RSSFeed | null {
  const item = findItem(items, path)
  return item && isRSSFeed(item) ? item : null
}

export function unreadOf(feed: RSSFeed): number {
  return feed.articles?.filter((article) => !article.isRead).length ?? 0
}

export function countFeeds(items: RSSItems): number {
  return Object.values(items).reduce((sum, item) => sum + (isRSSFeed(item) ? 1 : countFeeds(item)), 0)
}

export function countFailingFeeds(items: RSSItems): number {
  return Object.values(items).reduce((sum, item) => sum + (isRSSFeed(item) ? Number(item.hasError) : countFailingFeeds(item)), 0)
}

export function countUnreadArticles(items: RSSItems): number {
  return Object.values(items).reduce((sum, item) => sum + (isRSSFeed(item) ? unreadOf(item) : countUnreadArticles(item)), 0)
}

export function getFolderPaths(items: RSSItems | undefined, prefix = ""): string[] {
  if (!items) return []
  return Object.entries(items).flatMap(([name, item]) => {
    if (isRSSFeed(item)) return []
    const path = joinPath(prefix, name)
    return [path, ...getFolderPaths(item, path)]
  })
}

export function getFeedInfos(items: RSSItems | undefined): FeedInfo[] {
  if (!items) return []
  return Object.values(items).flatMap((item) => isRSSFeed(item) ? [{ url: item.url, title: item.title }] : getFeedInfos(item))
}

export function feedTitleByURL(items: RSSItems | undefined): Map<string, string> {
  return new Map(getFeedInfos(items).filter((info) => info.title).map((info) => [info.url, info.title ?? info.url]))
}

export function removeItem(items: RSSItems, path: string): RSSItems {
  const [head, ...rest] = path.split(SEPARATOR)
  const child = items[head]
  if (!child) return items
  if (rest.length === 0) {
    const next = { ...items }
    delete next[head]
    return next
  }
  if (isRSSFeed(child)) return items
  return { ...items, [head]: removeItem(child, rest.join(SEPARATOR)) }
}

function placeItem(items: RSSItems, path: string, item: RSSFeed | RSSItems): RSSItems {
  const [head, ...rest] = path.split(SEPARATOR)
  if (rest.length === 0) return { ...items, [head]: item }
  const child = items[head]
  const folder = child && !isRSSFeed(child) ? child : {}
  return { ...items, [head]: placeItem(folder, rest.join(SEPARATOR), item) }
}

export function moveItem(items: RSSItems, from: string, to: string): RSSItems {
  const item = findItem(items, from)
  if (!item || !to) return items
  return placeItem(removeItem(items, from), to, item)
}

export function addFolder(items: RSSItems, path: string): RSSItems {
  return findItem(items, path) ? items : placeItem(items, path, {})
}

export function updateFeeds(items: RSSItems, path: string, update: (feed: RSSFeed) => RSSFeed, prefix = ""): RSSItems {
  let changed = false
  const next: RSSItems = {}
  for (const [name, item] of Object.entries(items)) {
    const itemPath = joinPath(prefix, name)
    let updated: RSSFeed | RSSItems = item
    if (isRSSFeed(item)) {
      if (isInside(itemPath, path)) updated = update(item)
    } else if (isInside(itemPath, path) || isInside(path, itemPath)) {
      updated = updateFeeds(item, path, update, itemPath)
    }
    if (updated !== item) changed = true
    next[name] = updated
  }
  return changed ? next : items
}

export function markRead(items: RSSItems, mark: MarkRSSAsReadRequest): RSSItems {
  return updateFeeds(items, mark.itemPath, (feed) => {
    if (!feed.articles?.some((article) => !article.isRead && (mark.articleId === undefined || article.id === mark.articleId))) return feed
    return {
      ...feed,
      articles: feed.articles.map((article) =>
        mark.articleId === undefined || article.id === mark.articleId ? { ...article, isRead: true } : article
      ),
    }
  })
}

export function applyMarks(items: RSSItems, marks: readonly MarkRSSAsReadRequest[]): RSSItems {
  return marks.reduce(markRead, items)
}

export function isMarkRequest(value: unknown): value is MarkRSSAsReadRequest {
  return typeof value === "object" && value !== null && "itemPath" in value && typeof value.itemPath === "string"
}
