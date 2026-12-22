/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { isStartPageRequest, startPageFromCache } from "./start-page"

const WORKER_FOLDER = new URL("./", self.location.href).href
const SAVED_KEY = `${WORKER_FOLDER}?saved-start-page&__WB_REVISION__=4f1c9d`

type StartPageHandler = typeof startPageFromCache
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

const navigation = { mode: "navigate" } as Request
const redirect = {
  status: 0,
  type: "opaqueredirect",
} as Response

describe.each<[string, (fn: StartPageHandler) => StartPageHandler]>([
  ["as written", (fn) => fn],
  ["as the build copies it into the service worker", copiedIntoWorker],
])("startPageFromCache, %s", (_, prepare) => {
  const handler = prepare(startPageFromCache)
  const fetchMock = vi.fn<() => Promise<Response>>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    stubSavedPages({ [SAVED_KEY]: "saved page" })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("serves the saved start page immediately without waiting for the network", async () => {
    fetchMock.mockResolvedValue(new Response("new page"))

    const response = await handler({ request: navigation })

    expect(await response.text()).toBe("saved page")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("fetches from the server when no start page is saved", async () => {
    stubSavedPages({ [`${WORKER_FOLDER}assets/index-4f1c9d.js`]: "script" })
    fetchMock.mockResolvedValue(new Response("new page"))

    const response = await handler({ request: navigation })

    expect(await response.text()).toBe("new page")
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("passes a redirect from the server through when uncached", async () => {
    stubSavedPages({})
    fetchMock.mockResolvedValue(redirect)

    expect(await handler({ request: navigation })).toBe(redirect)
  })
})

describe.each<[string, (fn: StartPageMatcher) => StartPageMatcher]>([
  ["as written", (fn) => fn],
  ["as the build copies it into the service worker", copiedIntoWorker],
])("isStartPageRequest, %s", (_, prepare) => {
  const matches = prepare(isStartPageRequest)
  const originalHref = self.location.href

  afterEach(() => {
    vi.stubGlobal("location", new URL(originalHref))
  })

  it.each<[string, RequestMode, boolean]>([
    ["/", "navigate", true],
    ["/dashboard", "navigate", true],
    ["/instances/1?tab=trackers", "navigate", true],
    ["/settings?tab=instances", "navigate", true],
    ["/automations", "navigate", true],
    ["/add?url=magnet%3A%3Fxt%3Durn%3Abtih%3Aabc", "navigate", true],
    ["/?qui-sw-bypass=1", "navigate", false],
    ["/dashboard?qui-sw-bypass=1", "navigate", false],
    ["/login", "navigate", false],
    ["/setup", "navigate", false],
    ["/oauth2/callback?code=abc", "navigate", false],
    ["/oauth2/sign_out", "navigate", false],
    ["/outpost.goauthentik.io/start", "navigate", false],
    ["/other-app/page", "navigate", false],
    ["/", "cors", false],
    ["/api/auth/oidc/callback?code=abc", "navigate", false],
    ["/proxy/abc/sync/maindata", "navigate", false],
    ["/cdn-cgi/access/logout", "navigate", false],
    ["/.well-known/change-password", "navigate", false],
  ])("at root scope, %s as a %s request: %s", (path, mode, expected) => {
    vi.stubGlobal("location", new URL("https://qui.test/sw.js"))
    const url = new URL(path, "https://qui.test")

    expect(matches({ request: { mode } as Request, url })).toBe(expected)
  })

  it.each<[string, boolean]>([
    ["/qui/", true],
    ["/qui/dashboard", true],
    ["/qui/instances/1", true],
    ["/qui/?qui-sw-bypass=1", false],
    ["/qui/login", false],
    ["/qui/setup", false],
    ["/qui/api", false],
    ["/oauth2/callback", false],
    ["/dashboard", false],
  ])("at base-URL scope /qui/, %s: %s", (path, expected) => {
    vi.stubGlobal("location", new URL("https://qui.test/qui/sw.js"))
    const url = new URL(path, "https://qui.test")

    expect(matches({ request: { mode: "navigate" } as Request, url })).toBe(expected)
  })
})
