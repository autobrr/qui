/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { AddFailedError } from "@/lib/add-torrent-answer"
import { addUrlsByIndexer } from "@/lib/add-torrent-urls"
import type { AddTorrentResponse } from "@/types"
import { describe, expect, it } from "vitest"

type Request = { urls?: string[]; indexerId?: number; category?: string }

function recorder(fail?: number) {
  const calls: Request[] = []
  const add = async (request: Request): Promise<AddTorrentResponse> => {
    calls.push(request)
    if (fail !== undefined && request.indexerId === fail) throw new Error("indexer down")
    return { message: "ok", added: request.urls?.length ?? 0, failed: 0 }
  }
  return { calls, add }
}

describe("addUrlsByIndexer", () => {
  it("sends the URLs of each indexer in their own request with the shared options, and reports a failed request while it adds the rest", async () => {
    const { calls, add } = recorder()
    const response = await addUrlsByIndexer(add, { category: "movies" }, ["a", "b", "c"], { a: 1, b: 2, c: 1 })
    expect(calls).toEqual([
      { category: "movies", urls: ["a", "c"], indexerId: 1 },
      { category: "movies", urls: ["b"], indexerId: 2 },
    ])
    expect(response.added).toBe(3)
    expect(response.failed).toBe(0)

    calls.length = 0
    await addUrlsByIndexer(add, {}, ["a", "b"], { a: 4, b: 4 })
    await addUrlsByIndexer(add, {}, ["typed"])
    expect(calls).toEqual([{ urls: ["a", "b"], indexerId: 4 }, { urls: ["typed"], indexerId: undefined }])

    const failing = recorder(2)
    const partial = await addUrlsByIndexer(failing.add, {}, ["a", "b", "c"], { a: 1, b: 2, c: 2 })
    expect(partial.added).toBe(1)
    expect(partial.failed).toBe(2)
    expect(partial.failedURLs).toEqual([{ url: "b", error: "indexer down" }, { url: "c", error: "indexer down" }])
  })

  it("keeps the reason of each link when every link of an indexer fails, and lists the links of every indexer when all fail", async () => {
    const existing = { hash: "0123456789abcdef0123456789abcdef01234567", name: "Example.Movie.2024" }
    const duplicate = { url: "a", error: `Already in qBittorrent as "${existing.name}"`, existing }
    const refused = { url: "b", error: "qBittorrent rejected torrent URL" }
    const add = async (request: Request): Promise<AddTorrentResponse> => {
      if (request.indexerId === 3) return { message: "ok", added: 1, failed: 0 }
      const failedURLs = [duplicate, refused].filter(entry => request.urls?.includes(entry.url))
      throw new AddFailedError(`Failed to add all torrents: ${failedURLs[0].error}`, { message: "", added: 0, failed: failedURLs.length, failedURLs })
    }

    const partial = await addUrlsByIndexer(add, {}, ["a", "b", "c"], { a: 1, b: 2, c: 3 })
    expect(partial.failedURLs).toEqual([duplicate, refused])

    const error = await addUrlsByIndexer(add, {}, ["a", "b"], { a: 1, b: 2 }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(AddFailedError)
    if (!(error instanceof AddFailedError)) return
    expect(error.answer.failed).toBe(2)
    expect(error.answer.failedURLs).toEqual([duplicate, refused])

    const down = async (request: Request): Promise<AddTorrentResponse> => {
      if (request.indexerId === 2) throw new Error("indexer down")
      return add(request)
    }
    const mixed = await addUrlsByIndexer(down, {}, ["a", "b"], { a: 1, b: 2 }).catch((caught: unknown) => caught)
    expect(mixed).toBeInstanceOf(AddFailedError)
    if (!(mixed instanceof AddFailedError)) return
    expect(mixed.answer.failedURLs).toEqual([duplicate, { url: "b", error: "indexer down" }])

    const split = async (request: Request): Promise<AddTorrentResponse> => {
      if (request.indexerId === 3) return { message: "ok", added: 1, failed: 0 }
      const failedURLs = [refused, { ...duplicate, url: "d" }]
      throw new AddFailedError(`Failed to add all torrents: ${duplicate.error}`, { message: "", added: 0, failed: failedURLs.length, failedURLs })
    }
    const unlisted = await addUrlsByIndexer(split, {}, ["b,d", "c"], { "b,d": 1, c: 3 })
    expect(unlisted.failedURLs).toEqual([{ url: "b,d", error: "" }])
  })

  it("fails when every request fails, so the dialog stays open", async () => {
    const add = async (): Promise<AddTorrentResponse> => {
      throw new Error("indexer down")
    }
    await expect(addUrlsByIndexer(add, {}, ["a", "b"], { a: 1, b: 2 })).rejects.toThrow("indexer down")
  })
})
