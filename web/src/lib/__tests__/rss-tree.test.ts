/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import {
  addFolder,
  ancestorPaths,
  applyMarks,
  countFeeds,
  countUnreadArticles,
  findFeedByPath,
  getFolderPaths,
  isMarkRequest,
  markRead,
  movedPath,
  moveItem,
  removeItem,
  updateFeeds
} from "@/lib/rss-tree"
import type { RSSFeed, RSSItems } from "@/types"

function feed(uid: string, unread: number, read = 0): RSSFeed {
  return {
    uid,
    url: `https://feeds.example.invalid/${uid}`,
    hasError: false,
    isLoading: false,
    articles: [
      ...Array.from({ length: unread }, (_, index) => ({ id: `${uid}-u${index}`, date: "", title: `Unread ${index}`, isRead: false })),
      ...Array.from({ length: read }, (_, index) => ({ id: `${uid}-r${index}`, date: "", title: `Read ${index}`, isRead: true })),
    ],
  }
}

const tree: RSSItems = {
  Shows: { Daily: feed("daily", 2), Weekly: feed("weekly", 1, 1) },
  Movies: feed("movies", 3),
}

describe("rss tree", () => {
  it("finds, counts, and lists folders", () => {
    expect(findFeedByPath(tree, "Shows\\Daily")?.uid).toBe("daily")
    expect(findFeedByPath(tree, "Shows")).toBeNull()
    expect(countFeeds(tree)).toBe(3)
    expect(countUnreadArticles(tree)).toBe(6)
    expect(getFolderPaths(tree)).toEqual(["Shows"])
    expect(ancestorPaths("A\\B\\C")).toEqual(["A", "A\\B"])
  })

  it("marks one article, one feed, or a whole folder read without touching the rest", () => {
    const one = markRead(tree, { itemPath: "Shows\\Daily", articleId: "daily-u0" })
    expect(countUnreadArticles(one)).toBe(5)
    expect(one.Movies).toBe(tree.Movies)

    const folder = markRead(tree, { itemPath: "Shows" })
    expect(countUnreadArticles(folder)).toBe(3)
    expect(countUnreadArticles(markRead(tree, { itemPath: "" }))).toBe(0)
    expect(markRead(folder, { itemPath: "Shows" })).toBe(folder)
  })

  it("lays pending marks over a newer frame of the stream", () => {
    const frame: RSSItems = { ...tree, Movies: feed("movies", 4) }
    const merged = applyMarks(frame, [{ itemPath: "Movies", articleId: "movies-u3" }, { itemPath: "Shows\\Weekly" }])
    expect(findFeedByPath(merged, "Movies")?.articles?.find((article) => article.id === "movies-u3")?.isRead).toBe(true)
    expect(countUnreadArticles(merged)).toBe(2 + 3)
  })

  it("removes, moves, and adds items without changing the old tree", () => {
    const removed = removeItem(tree, "Shows\\Daily")
    expect(Object.keys(removed.Shows)).toEqual(["Weekly"])
    expect(findFeedByPath(tree, "Shows\\Daily")).not.toBeNull()

    const moved = moveItem(tree, "Shows", "Series")
    expect(findFeedByPath(moved, "Series\\Weekly")?.uid).toBe("weekly")
    expect(moved.Shows).toBeUndefined()

    expect(getFolderPaths(addFolder(tree, "New\\Nested"))).toEqual(["Shows", "New", "New\\Nested"])
    expect(movedPath("Shows\\Daily", "Shows", "Series")).toBe("Series\\Daily")
    expect(movedPath("Showsy", "Shows", "Series")).toBe("Showsy")
  })

  it("updates every feed below a path", () => {
    const loading = updateFeeds(tree, "Shows", (item) => ({ ...item, isLoading: true }))
    expect(findFeedByPath(loading, "Shows\\Daily")?.isLoading).toBe(true)
    expect(findFeedByPath(loading, "Movies")?.isLoading).toBe(false)
  })

  it("reads the variables of a mark request", () => {
    expect(isMarkRequest({ itemPath: "Movies" })).toBe(true)
    expect(isMarkRequest("Movies")).toBe(false)
    expect(isMarkRequest(undefined)).toBe(false)
  })
})
