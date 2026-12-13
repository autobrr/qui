/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { MutationObserver, QueryClient } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { isBehind, markArrivalAfterReload, reloadBehindPage, serverBuildQuery, watchInitialServerBuild } from "@/lib/page-version"
import type { ApplicationInfo } from "@/types"

const offlineCopy = vi.hoisted(() => ({ clear: vi.fn(async () => {}) }))
const requests = vi.hoisted(() => ({ writeInFlight: false }))
vi.mock("@/lib/api", () => ({ api: {}, clearQuiServiceWorker: offlineCopy.clear, writeInFlight: () => requests.writeInFlight }))

const reload = vi.fn()

function serverRuns(version: string, commit?: string): QueryClient {
  const queryClient = new QueryClient()
  const info: Partial<ApplicationInfo> = { version, commit }
  queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, info)
  return queryClient
}

async function reloaded(): Promise<number> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  return reload.mock.calls.length
}

function pageFades(animations: { finished: Promise<void> }[]) {
  Object.defineProperty(document.body, "getAnimations", { configurable: true, value: () => animations })
}

beforeEach(() => {
  reload.mockReset()
  offlineCopy.clear.mockReset()
  offlineCopy.clear.mockResolvedValue(undefined)
  sessionStorage.clear()
  requests.writeInFlight = false
  window.__QUI_VERSION__ = "1.14.2"
  window.__QUI_COMMIT__ = "aaaaaaa"
  vi.stubGlobal("location", { ...window.location, reload })
  pageFades([])
})

afterEach(() => {
  delete window.__QUI_VERSION__
  delete window.__QUI_COMMIT__
  delete document.documentElement.dataset.pageVersion
  vi.useRealTimers()
})

describe("isBehind", () => {
  it.each([
    { name: "same version and commit", page: { version: "1.15.0", commit: "aaaaaaa" }, server: { version: "1.15.0", commit: "aaaaaaa" }, behind: false },
    { name: "same version label, other commit", page: { version: "pr-4801", commit: "aaaaaaa" }, server: { version: "pr-4801", commit: "bbbbbbb" }, behind: true },
    { name: "same version, a build without a commit", page: { version: "1.15.0" }, server: { version: "1.15.0", commit: "bbbbbbb" }, behind: false },
  ])("$name", ({ page, server, behind }) => {
    expect(isBehind(page, server)).toBe(behind)
  })
})

describe("reloadBehindPage", () => {
  it("keeps the page on a filter, sort, or search change", async () => {
    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), false)

    expect(await reloaded()).toBe(0)
  })

  it("keeps the page while a write that is no mutation is in flight", async () => {
    requests.writeInFlight = true

    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), true)

    expect(await reloaded()).toBe(0)
  })

  it("keeps the page while a save is in flight", async () => {
    const queryClient = serverRuns("1.15.0", "bbbbbbb")
    void new MutationObserver(queryClient, { mutationFn: () => new Promise<void>(() => {}) }).mutate()

    reloadBehindPage(queryClient, true)

    expect(await reloaded()).toBe(0)
  })

  it("reloads one time for a build that the page cannot reach", async () => {
    const queryClient = serverRuns("1.15.0", "bbbbbbb")

    reloadBehindPage(queryClient, true)
    await reloaded()
    reloadBehindPage(queryClient, true)

    expect(await reloaded()).toBe(1)
  })

  it("reloads again when the server moves to another build", async () => {
    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), true)
    await reloaded()
    reloadBehindPage(serverRuns("1.15.1", "ccccccc"), true)

    expect(await reloaded()).toBe(2)
  })

  it("reloads after the offline copy is gone", async () => {
    let cleared = () => {}
    offlineCopy.clear.mockReturnValue(new Promise<void>((resolve) => { cleared = resolve }))

    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), true)
    expect(await reloaded()).toBe(0)

    cleared()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it("reloads after the page has faded out", async () => {
    let faded = () => {}
    pageFades([{ finished: new Promise<void>((resolve) => { faded = resolve }) }])

    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), true)
    expect(await reloaded()).toBe(0)
    expect(document.documentElement.dataset.pageVersion).toBe("leaving")

    faded()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it("keeps a page that qui did not serve", async () => {
    delete window.__QUI_VERSION__

    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), true)

    expect(await reloaded()).toBe(0)
  })
})

describe("the page after a reload", () => {
  it("fades in for one load after a reload onto the build of the server", async () => {
    reloadBehindPage(serverRuns("1.15.0", "bbbbbbb"), true)
    await reloaded()
    markArrivalAfterReload()
    expect(document.documentElement.dataset.pageVersion).toBe("arrived")
    delete document.documentElement.dataset.pageVersion

    markArrivalAfterReload()

    expect(document.documentElement.dataset.pageVersion).toBeUndefined()
  })
})

describe("watchInitialServerBuild", () => {
  it("reloads automatically on first build check when the cached page is behind and untouched", async () => {
    const queryClient = new QueryClient()
    const stop = watchInitialServerBuild(queryClient)

    queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, { version: "1.15.0", commit: "bbbbbbb" })

    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    stop()
  })

  it("does not auto-reload if the user already interacted before the build check settled", async () => {
    const queryClient = new QueryClient()
    const stop = watchInitialServerBuild(queryClient)

    window.dispatchEvent(new Event("pointerdown"))
    queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, { version: "1.15.0", commit: "bbbbbbb" })

    expect(await reloaded()).toBe(0)
    stop()
  })

  it("only auto-reloads on the first build check, not after an initial matching build", async () => {
    const queryClient = new QueryClient()
    const stop = watchInitialServerBuild(queryClient)

    queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, { version: "1.14.2", commit: "aaaaaaa" })
    queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, { version: "1.15.0", commit: "bbbbbbb" })

    expect(await reloaded()).toBe(0)
    stop()
  })

  it("does not auto-reload on the /add route so incoming file or magnet launches are preserved", async () => {
    vi.stubGlobal("location", { ...window.location, pathname: "/add", reload })
    const queryClient = new QueryClient()
    const stop = watchInitialServerBuild(queryClient)

    queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, { version: "1.15.0", commit: "bbbbbbb" })

    expect(await reloaded()).toBe(0)
    stop()
  })

  it("does not auto-reload when a file launch arrived via launchQueue", async () => {
    const { consumeLaunchQueueEvent, setupLaunchQueueConsumer } = await import("@/lib/launch-queue")
    let consumer: ((params: { targetURL?: string; files?: FileSystemFileHandle[] }) => void | Promise<void>) | undefined
    vi.stubGlobal("launchQueue", {
      setConsumer: (fn: (params: { targetURL?: string; files?: FileSystemFileHandle[] }) => void | Promise<void>) => {
        consumer = fn
      },
    })
    setupLaunchQueueConsumer()
    await consumer?.({
      files: [{ getFile: async () => new File(["data"], "sample.torrent") } as FileSystemFileHandle],
    })
    expect(consumeLaunchQueueEvent()).not.toBeNull()

    const queryClient = new QueryClient()
    const stop = watchInitialServerBuild(queryClient)

    queryClient.setQueryData<Partial<ApplicationInfo>>(serverBuildQuery.queryKey, { version: "1.15.0", commit: "bbbbbbb" })

    expect(await reloaded()).toBe(0)
    stop()
  })
})
