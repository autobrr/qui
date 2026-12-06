/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"

type Handoff = typeof import("@/lib/loading-handoff")

const node = document.createElement("div")

function bootShell(animations: { startTime: number | null }[]) {
  const shell = document.createElement("div")
  document.body.append(shell)
  Object.assign(shell, { getAnimations: () => animations })
  return shell
}

describe("the wait that the loaders of one page load share", () => {
  let handoff: Handoff
  let now: MockInstance<typeof performance.now>

  beforeEach(async () => {
    vi.resetModules()
    handoff = await import("@/lib/loading-handoff")
    now = vi.spyOn(performance, "now").mockReturnValue(1000)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it("starts with the first page loader", () => {
    expect(handoff.loadingAge()).toBe(0)
    handoff.trackPageLoader(node)
    now.mockReturnValue(1250)
    expect(handoff.loadingAge()).toBe(250)
  })

  it("goes on in a loader that takes over within the handoff time", () => {
    const hide = handoff.trackPageLoader(node)
    now.mockReturnValue(1500)
    hide?.()
    now.mockReturnValue(1800)
    expect(handoff.loadingAge()).toBe(800)
    const hideNext = handoff.trackPageLoader(node)
    now.mockReturnValue(2600)
    expect(handoff.loadingAge()).toBe(1600)
    hideNext?.()
    now.mockReturnValue(2901)
    expect(handoff.loadingAge()).toBe(0)
  })

  it("starts again for a loader that shows after the handoff time", () => {
    const hide = handoff.trackPageLoader(node)
    now.mockReturnValue(1500)
    hide?.()
    now.mockReturnValue(1801)
    expect(handoff.loadingAge()).toBe(0)
    handoff.trackPageLoader(node)
    now.mockReturnValue(1901)
    expect(handoff.loadingAge()).toBe(100)
  })

  it("lasts while one of two loaders still shows", () => {
    const hideFirst = handoff.trackPageLoader(node)
    handoff.trackPageLoader(node)
    now.mockReturnValue(1500)
    hideFirst?.()
    now.mockReturnValue(9000)
    expect(handoff.loadingAge()).toBe(8000)
  })

  it("starts when the boot shell started its own wait", () => {
    const shell = bootShell([{ startTime: 550 }])
    handoff.adoptBootShell(shell)
    now.mockReturnValue(1030)
    expect(handoff.loadingAge()).toBe(480)
  })

  it("counts a boot shell that has not started to animate from now", () => {
    handoff.adoptBootShell(bootShell([{ startTime: null }]))
    now.mockReturnValue(1030)
    expect(handoff.loadingAge()).toBe(30)
  })

  it("counts a boot shell that shows without a wait as past each delay", () => {
    handoff.adoptBootShell(bootShell([]))
    expect(handoff.loadingAge()).toBeGreaterThanOrEqual(10_000)
  })

  it("keeps the boot shell on screen until the first page loader shows, which goes on with its wait", () => {
    const shell = bootShell([{ startTime: 300 }])
    handoff.adoptBootShell(shell)
    now.mockReturnValue(5000)
    expect(shell.isConnected).toBe(true)
    expect(handoff.loadingAge()).toBe(4700)

    const hide = handoff.trackPageLoader(node)
    expect(shell.isConnected).toBe(false)
    now.mockReturnValue(5400)
    hide?.()
    now.mockReturnValue(5600)
    expect(handoff.loadingAge()).toBe(5300)
  })

  it("takes the boot shell away for a first screen that is no loader, and ends the wait after the handoff time", () => {
    const shell = bootShell([{ startTime: 300 }])
    handoff.adoptBootShell(shell)
    now.mockReturnValue(1200)
    handoff.dropBootShell()
    expect(shell.isConnected).toBe(false)
    now.mockReturnValue(1500)
    expect(handoff.loadingAge()).toBe(1200)
    now.mockReturnValue(1501)
    expect(handoff.loadingAge()).toBe(0)
    handoff.dropBootShell()
    expect(handoff.loadingAge()).toBe(0)
  })

  it("does nothing on a page without a boot shell", () => {
    handoff.adoptBootShell(null)
    handoff.dropBootShell()
    expect(handoff.loadingAge()).toBe(0)
  })

  it("says that the app skeleton was on screen only after the app skeleton showed", () => {
    handoff.adoptBootShell(bootShell([{ startTime: 300 }]))
    const hideLoader = handoff.trackPageLoader(node)
    now.mockReturnValue(1400)
    expect(handoff.shellSkeletonAge()).toBe(0)
    hideLoader?.()

    const hideSkeleton = handoff.trackShellSkeleton(node)
    now.mockReturnValue(1600)
    expect(handoff.shellSkeletonAge()).toBe(200)
    expect(handoff.loadingAge()).toBe(1300)
    hideSkeleton?.()
    now.mockReturnValue(1900)
    expect(handoff.shellSkeletonAge()).toBe(500)
    now.mockReturnValue(1901)
    expect(handoff.shellSkeletonAge()).toBe(0)
  })
})
