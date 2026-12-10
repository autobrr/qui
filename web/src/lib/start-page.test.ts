/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { isStartPageRequest, startPageFromServer } from "./start-page"

const WORKER_FOLDER = new URL("./", self.location.href).href
const SAVED_KEY = `${WORKER_FOLDER}?saved-start-page&__WB_REVISION__=4f1c9d`

type StartPageHandler = typeof startPageFromServer
type StartPageMatcher = typeof isStartPageRequest

function copiedIntoWorker<T>(fn: T): T {
  return (0, eval)(`(${String(fn)})`) as T
}

function stubSavedPages(saved: Record<string, string>): void {
  vi.stubGlobal("caches", {
    match: async (wanted: string, options?: { ignoreSearch?: boolean }) => {
      for (const [key, body] of Object.entries(saved)) {
        const same = options?.ignoreSearch ? key.split("?")[0] === wanted.split("?")[0] : key === wanted
        if (same) return new Response(body)
      }
      return undefined
    },
  })
}

function stubServer(answer: () => Promise<Response>): void {
  vi.stubGlobal("fetch", answer)
}

const navigation = { mode: "navigate" } as Request
const redirect = {
  status: 0,
  type: "opaqueredirect",
  clone: () => ({ arrayBuffer: async () => new ArrayBuffer(0) }),
} as Response

describe.each<[string, (fn: StartPageHandler) => StartPageHandler]>([
  ["as written", (fn) => fn],
  ["as the build copies it into the service worker", copiedIntoWorker],
])("startPageFromServer, %s", (_, prepare) => {
  const handler = prepare(startPageFromServer)

  beforeEach(() => {
    vi.useFakeTimers()
    stubSavedPages({ [SAVED_KEY]: "saved page" })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("gives the page of the server when it answers in time", async () => {
    stubServer(async () => new Response("new page"))

    const response = await handler({ request: navigation })

    expect(await response.text()).toBe("new page")
  })

  it("passes a redirect of the server through", async () => {
    stubServer(async () => redirect)

    expect(await handler({ request: navigation })).toBe(redirect)
  })

  it.each<[string, () => Promise<Response>]>([
    ["answers with a server error", async () => new Response("bad gateway", { status: 500 })],
    ["cannot be reached", async () => Promise.reject(new TypeError("Load failed"))],
  ])("gives the saved start page when the server %s", async (_case, answer) => {
    stubServer(answer)

    const response = await handler({ request: navigation })

    expect(await response.text()).toBe("saved page")
  })

  it("waits 1 second for the server, then gives the saved start page", async () => {
    stubServer(() => new Promise<Response>(() => {}))
    let body: string | undefined
    void handler({ request: navigation })
      .then((response) => response.text())
      .then((text) => {
        body = text
      })

    await vi.advanceTimersByTimeAsync(999)
    expect(body).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1)
    expect(body).toBe("saved page")
  })

  it("gives the saved start page when the page of the server stops after its headers", async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("<!doctype html>"))
      },
    })
    stubServer(async () => new Response(stalled))
    let body: string | undefined
    void handler({ request: navigation })
      .then((response) => response.text())
      .then((text) => {
        body = text
      })

    await vi.advanceTimersByTimeAsync(1000)
    expect(body).toBe("saved page")
  })

  it("fails when the server cannot be reached and no start page is saved", async () => {
    stubSavedPages({ [`${WORKER_FOLDER}assets/index-4f1c9d.js`]: "script" })
    stubServer(async () => Promise.reject(new TypeError("Load failed")))

    await expect(handler({ request: navigation })).rejects.toThrow("Load failed")
  })
})

describe.each<[string, (fn: StartPageMatcher) => StartPageMatcher]>([
  ["as written", (fn) => fn],
  ["as the build copies it into the service worker", copiedIntoWorker],
])("isStartPageRequest, %s", (_, prepare) => {
  const matches = prepare(isStartPageRequest)

  it.each<[string, RequestMode, boolean]>([
    ["/", "navigate", true],
    ["/instances/1?tab=trackers", "navigate", true],
    ["/qui/dashboard", "navigate", true],
    ["/", "cors", false],
    ["/api/auth/oidc/callback?code=abc", "navigate", false],
    ["/qui/api", "navigate", false],
    ["/proxy/abc/sync/maindata", "navigate", false],
    ["/cdn-cgi/access/logout", "navigate", false],
    ["/.well-known/change-password", "navigate", false],
  ])("%s as a %s request: %s", (path, mode, expected) => {
    const url = new URL(path, "https://qui.test")

    expect(matches({ request: { mode } as Request, url })).toBe(expected)
  })
})
