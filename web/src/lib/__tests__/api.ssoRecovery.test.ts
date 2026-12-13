/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api } from "@/lib/api"

const assign = vi.fn()
const unregister = vi.fn(async () => true)
const cacheDelete = vi.fn(async () => true)

beforeEach(() => {
  assign.mockReset()
  unregister.mockReset()
  cacheDelete.mockReset()
  sessionStorage.clear()
  vi.stubGlobal("location", {
    ...window.location,
    origin: "https://qui.test",
    pathname: "/dashboard",
    assign,
  })
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true })
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistrations: vi.fn(async () => [{ scope: "https://qui.test/", unregister }]),
    },
  })
  vi.stubGlobal("caches", {
    keys: vi.fn(async () => ["workbox-precache-v2-https://qui.test/"]),
    delete: cacheDelete,
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

describe("SSO recovery narrowing", () => {
  it("does not reload or wipe the service worker on a transient network error", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Load failed"))

    await expect(api.checkAuth()).rejects.toThrow("Load failed")

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls[1]?.[0]).toBe("/api/auth/validate")
    expect(fetchSpy.mock.calls[1]?.[1]).toMatchObject({ method: "GET", redirect: "manual" })
    expect(assign).not.toHaveBeenCalled()
    expect(unregister).not.toHaveBeenCalled()
    expect(cacheDelete).not.toHaveBeenCalled()
  })

  it("coalesces concurrent network failures into one side-effect-free GET probe and bypasses SW on opaqueredirect", async () => {
    const opaqueRedirect = { type: "opaqueredirect", status: 0, headers: new Headers() } as Response
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      if (input === "/api/auth/validate") {
        return Promise.resolve(opaqueRedirect)
      }
      return Promise.reject(new TypeError("Failed to fetch"))
    })

    const p1 = api.deleteInstance(1).catch(() => {})
    const p2 = api.getInstances()
    await expect(p2).rejects.toThrow("Failed to fetch")
    expect(assign).toHaveBeenCalledTimes(1)

    expect(assign).toHaveBeenCalledWith("https://qui.test/?qui-sw-bypass=1")
    const probeCalls = fetchSpy.mock.calls.filter(([url]) => url === "/api/auth/validate")
    expect(probeCalls).toHaveLength(1)
    expect(probeCalls[0]?.[1]).toMatchObject({ method: "GET", redirect: "manual" })
    expect(unregister).not.toHaveBeenCalled()
    expect(cacheDelete).not.toHaveBeenCalled()
    expect(sessionStorage.getItem("qui_sso_recovered")).toBe("1")
    void p1
  })

  it("navigates with SW bypass when a forward-auth proxy returns 401 on /api/auth/me", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Unauthorized", {
        status: 401,
        headers: { "Content-Type": "text/plain", "WWW-Authenticate": "Bearer" },
      })
    )

    void api.checkAuth()
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1))

    expect(assign).toHaveBeenCalledWith("https://qui.test/?qui-sw-bypass=1")
    expect(unregister).not.toHaveBeenCalled()
  })

  it("does not trigger SSO recovery on qui's own 401 JSON or 403 Unauthorized for /api/auth/me", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Not authenticated" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response("Unauthorized", {
          status: 403,
          headers: { "Content-Type": "text/plain" },
        })
      )

    await expect(api.checkAuth()).rejects.toThrow("Not authenticated")
    await expect(api.checkAuth()).rejects.toThrow("Unauthorized")
    expect(assign).not.toHaveBeenCalled()
  })

  it("aborts a stalled SSO probe after a short timeout so the original error surfaces", async () => {
    vi.useFakeTimers()
    let probeAborted = false
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      if (input === "/api/auth/validate") {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            probeAborted = true
            reject(new DOMException("Aborted", "AbortError"))
          })
        })
      }
      return Promise.reject(new TypeError("Failed to fetch"))
    })

    const outcome = api.checkAuth().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(3_500)

    const error = await outcome
    expect(probeAborted).toBe(true)
    expect(error).toBeInstanceOf(TypeError)
    expect((error as TypeError).message).toBe("Failed to fetch")
    expect(assign).not.toHaveBeenCalled()
  })

  it("skips the SSO probe when recovery navigation is already guarded", async () => {
    sessionStorage.setItem("qui_sso_recovery_attempted", "1")
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))

    await expect(api.checkAuth()).rejects.toThrow("Failed to fetch")

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(assign).not.toHaveBeenCalled()
  })

  it("detects large HTML responses without Content-Type from the validate probe without hanging on clone cancellation", async () => {
    const largeHtml = `<!doctype html><html><body>${"a".repeat(4096)}</body></html>`
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      if (input === "/api/auth/validate") {
        const response = new Response(largeHtml, { status: 200 })
        response.headers.delete("content-type")
        return Promise.resolve(response)
      }
      return Promise.reject(new TypeError("Failed to fetch"))
    })

    void api.checkAuth()
    await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(1), { timeout: 1000 })

    expect(assign).toHaveBeenCalledWith("https://qui.test/?qui-sw-bypass=1")
  })
})
