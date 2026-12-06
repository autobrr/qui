/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { isStreamStatusDegraded, type StreamStatus, type StreamStatusInput, useStreamStatus } from "@/hooks/torrent-table/useStreamStatus"
import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("react-i18next", async (importOriginal) => {
  const translation = { t: (key: string) => key, i18n: { resolvedLanguage: "en", language: "en" } }
  return {
    ...(await importOriginal<typeof import("react-i18next")>()),
    useTranslation: () => translation,
  }
})

const CONNECTING = "statusBar.streamStatus.connecting.label"

function input(overrides: Partial<StreamStatusInput> = {}): StreamStatusInput {
  return { isCrossSeedFiltering: false, isStreaming: false, streamConnected: true, hasRows: true, ...overrides }
}

function renderStatus(initial: StreamStatusInput) {
  const seen: StreamStatus[] = []
  const view = renderHook((props: StreamStatusInput) => {
    const status = useStreamStatus(props)
    seen.push(status)
    return status
  }, { initialProps: initial })
  return { ...view, seen }
}

describe("useStreamStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("shows no connecting state when the open stream sends the first snapshot within the grace window", () => {
    const { result, rerender, seen } = renderStatus(input())

    act(() => vi.advanceTimersByTime(5))
    rerender(input({ isStreaming: true }))
    act(() => vi.advanceTimersByTime(1000))

    expect(result.current.tone).toBe("success")
    expect(seen.filter(status => status.label === CONNECTING || status.tone !== "muted" && status.tone !== "success")).toEqual([])
  })

  it.each([true, false])("shows a grey connecting dot after the grace window when the stream connection is %s", (streamConnected) => {
    const { result } = renderStatus(input({ streamConnected }))

    act(() => vi.advanceTimersByTime(799))
    expect(result.current.label).toBe("")

    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toMatchObject({ label: CONNECTING, tone: "muted", dotOnly: true })
    expect(isStreamStatusDegraded(result.current)).toBe(false)
  })

  it.each([
    ["reconnecting", { streamRetrying: true }],
    ["fallback", { streamError: "stream closed by the server", hasRows: false }],
  ] as const)("shows the %s state as degraded from the first render", (_phase, stream) => {
    const { result } = renderStatus(input(stream))

    expect(isStreamStatusDegraded(result.current)).toBe(true)
  })
})
