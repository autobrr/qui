/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const serviceWorker = vi.hoisted(() => ({ clear: vi.fn(async () => {}) }))

vi.mock("@/lib/api", () => ({
  clearQuiServiceWorker: serviceWorker.clear,
}))

vi.mock("./lib/demo", () => ({
  isDemo: false,
}))

const reload = vi.fn()
const registeredWindowListeners: Array<{
  type: string
  listener: EventListenerOrEventListenerObject
  options?: boolean | AddEventListenerOptions
}> = []

const nativeWindowAddEventListener = window.addEventListener.bind(window)
const nativeWindowRemoveEventListener = window.removeEventListener.bind(window)

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: online,
  })
}

function setPageBuild(version: string, commit: string): void {
  window.__QUI_VERSION__ = version
  window.__QUI_COMMIT__ = commit
}

function dispatchPreloadError(): Event {
  const event = new Event("vite:preloadError", { cancelable: true })
  window.dispatchEvent(event)
  return event
}

function clearWindowListeners(): void {
  for (const { type, listener, options } of registeredWindowListeners.splice(0)) {
    nativeWindowRemoveEventListener(type, listener, options)
  }
}

async function setupFreshPWA(): Promise<void> {
  clearWindowListeners()
  vi.resetModules()
  const { setupPWAAutoUpdate } = await import("./pwa")
  setupPWAAutoUpdate()
}

beforeEach(() => {
  reload.mockReset()
  serviceWorker.clear.mockReset()
  serviceWorker.clear.mockResolvedValue(undefined)
  sessionStorage.clear()
  setOnline(true)
  setPageBuild("1.38.0", "aaaaaaa")
  vi.stubGlobal("location", { ...window.location, reload })
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: vi.fn(() => new Promise(() => {})) },
  })
  vi.spyOn(window, "addEventListener").mockImplementation((type, listener, options) => {
    registeredWindowListeners.push({ type, listener, options })
    nativeWindowAddEventListener(type, listener, options)
  })
})

afterEach(() => {
  clearWindowListeners()
  delete window.__QUI_VERSION__
  delete window.__QUI_COMMIT__
})

describe("setupPWAAutoUpdate preload error recovery", () => {
  it("clears the service worker before reloading and prevents default while recovering", async () => {
    let finishClear = () => {}
    serviceWorker.clear.mockReturnValue(new Promise<void>((resolve) => {
      finishClear = resolve
    }))

    await setupFreshPWA()
    const event = dispatchPreloadError()

    expect(event.defaultPrevented).toBe(true)
    expect(serviceWorker.clear).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()

    finishClear()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it("stops reloading on a repeated preload error for the same build", async () => {
    await setupFreshPWA()

    const first = dispatchPreloadError()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))

    await setupFreshPWA()
    const second = dispatchPreloadError()

    expect(reload).toHaveBeenCalledTimes(1)
    expect(serviceWorker.clear).toHaveBeenCalledTimes(1)
    expect(first.defaultPrevented).toBe(true)
    expect(second.defaultPrevented).toBe(false)
  })

  it("recovers again when the page moves to a newer build", async () => {
    await setupFreshPWA()

    dispatchPreloadError()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))

    setPageBuild("1.38.0", "bbbbbbb")
    await setupFreshPWA()
    const next = dispatchPreloadError()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2))

    expect(next.defaultPrevented).toBe(true)
    expect(serviceWorker.clear).toHaveBeenCalledTimes(2)
  })

  it("coalesces concurrent preload errors while clearing the service worker", async () => {
    let finishClear = () => {}
    serviceWorker.clear.mockReturnValue(new Promise<void>((resolve) => {
      finishClear = resolve
    }))

    await setupFreshPWA()
    const first = dispatchPreloadError()
    const second = dispatchPreloadError()

    expect(first.defaultPrevented).toBe(true)
    expect(second.defaultPrevented).toBe(true)
    expect(serviceWorker.clear).toHaveBeenCalledTimes(1)

    finishClear()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
  })

  it("lets Vite surface a later error when clearing the service worker outlasts the limit", async () => {
    vi.useFakeTimers()
    serviceWorker.clear.mockReturnValue(new Promise<void>(() => {}))

    await setupFreshPWA()
    const first = dispatchPreloadError()
    vi.runAllTimers()
    const later = dispatchPreloadError()
    vi.useRealTimers()

    expect(first.defaultPrevented).toBe(true)
    expect(later.defaultPrevented).toBe(false)
    expect(serviceWorker.clear).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it("does not reload or clear when offline", async () => {
    setOnline(false)
    await setupFreshPWA()

    const event = dispatchPreloadError()

    expect(event.defaultPrevented).toBe(false)
    expect(serviceWorker.clear).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("lets Vite surface the error without reloading when sessionStorage cannot persist the guard", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage disabled", "SecurityError")
    })

    await setupFreshPWA()
    const event = dispatchPreloadError()

    expect(event.defaultPrevented).toBe(false)
    expect(serviceWorker.clear).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})
