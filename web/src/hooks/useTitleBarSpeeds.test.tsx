/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ReactNode } from "react"
import type { TorrentStreamPayload } from "@/types"
import { STREAM_ERROR_DISCONNECTED } from "@/lib/sync-stream-state"
import { changeLanguage, initI18n } from "@/i18n"

const mocks = vi.hoisted(() => ({
  streamState: {
    connected: true,
    initialized: true,
    dataStalled: false,
    error: null,
    retrying: false,
    retryAttempt: 0,
  },
  getTransferInfo: vi.fn(),
  onStreamMessage: undefined as ((payload: TorrentStreamPayload) => void) | undefined,
  visibility: { isHidden: false, isHiddenDelayed: false, isVisible: true },
}))

vi.mock("@/contexts/SyncStreamContext", () => ({
  useSyncStream: (_params: unknown, options: { onMessage: (payload: TorrentStreamPayload) => void }) => {
    mocks.onStreamMessage = options.onMessage
    return mocks.streamState
  },
}))
vi.mock("@/hooks/useDelayedVisibility", () => ({ useDelayedVisibility: () => mocks.visibility }))
vi.mock("@/lib/api", () => ({ api: { getTransferInfo: mocks.getTransferInfo } }))
vi.mock("@/lib/speedUnits", () => ({
  useSpeedUnits: () => ["bytes", vi.fn()],
  formatSpeedWithUnit: (speed: number) => `${speed} B/s`,
}))

import { useTitleBarSpeeds } from "@/hooks/useTitleBarSpeeds"

beforeEach(async () => {
  await initI18n()
  await changeLanguage("en")
})

afterEach(() => {
  cleanup()
  mocks.streamState.connected = true
  mocks.streamState.error = null
  mocks.streamState.dataStalled = false
  mocks.onStreamMessage = undefined
  mocks.visibility.isHidden = false
  mocks.visibility.isHiddenDelayed = false
  mocks.visibility.isVisible = true
  mocks.getTransferInfo.mockReset()
})

it("keeps visible foreground speeds in the title while stalled REST polling starts", async () => {
  mocks.getTransferInfo.mockImplementation(() => new Promise(() => undefined))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result, rerender, unmount } = renderHook(() => useTitleBarSpeeds({
    instanceId: 1,
    foregroundSpeeds: { dl: 5, up: 6 },
  }), { wrapper })

  expect(result.current).toBe("D: 5 B/s U: 6 B/s")
  mocks.streamState.dataStalled = true
  rerender()

  expect(result.current).toBe("D: 5 B/s U: 6 B/s")
  await waitFor(() => expect(mocks.getTransferInfo).toHaveBeenCalledWith(1))
  unmount()
  client.clear()
})

it("keeps newer foreground speeds until a post-stall REST response arrives", async () => {
  let resolveFetch: (value: { dl_info_speed: number; up_info_speed: number }) => void = () => {}
  mocks.getTransferInfo.mockImplementation(() => new Promise(resolve => { resolveFetch = resolve }))

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["transfer-info", 1], { dl_info_speed: 1, up_info_speed: 2 })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result, rerender, unmount } = renderHook(() => useTitleBarSpeeds({
    instanceId: 1,
    foregroundSpeeds: { dl: 5, up: 6 },
  }), { wrapper })

  expect(result.current).toBe("D: 5 B/s U: 6 B/s")
  mocks.streamState.dataStalled = true
  rerender()

  expect(result.current).toBe("D: 5 B/s U: 6 B/s")
  await waitFor(() => expect(mocks.getTransferInfo).toHaveBeenCalledWith(1))

  resolveFetch({ dl_info_speed: 7, up_info_speed: 8 })
  await waitFor(() => expect(result.current).toBe("D: 7 B/s U: 8 B/s"))
  unmount()
  client.clear()
})

it("keeps the last speeds while the tab is hidden for less than the delay", () => {
  mocks.getTransferInfo.mockImplementation(() => new Promise(() => undefined))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result, rerender, unmount } = renderHook(({ foregroundSpeeds }) => useTitleBarSpeeds({
    instanceId: 1,
    foregroundSpeeds,
  }), { wrapper, initialProps: { foregroundSpeeds: { dl: 5, up: 6 } } })

  expect(result.current).toBe("D: 5 B/s U: 6 B/s")
  mocks.visibility.isHidden = true
  mocks.visibility.isVisible = false
  rerender({ foregroundSpeeds: { dl: 9, up: 9 } })

  expect(result.current).toBe("D: 5 B/s U: 6 B/s")
  unmount()
  client.clear()
})

it("clears cached speeds during a stall without foreground or fresh REST data", () => {
  mocks.getTransferInfo.mockImplementation(() => new Promise(() => undefined))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["transfer-info", 1], { dl_info_speed: 1, up_info_speed: 2 })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result, rerender, unmount } = renderHook(() => useTitleBarSpeeds({
    instanceId: 1,
  }), { wrapper })

  expect(result.current).toBe("D: 1 B/s U: 2 B/s")
  mocks.streamState.dataStalled = true
  rerender()

  expect(result.current).toBeUndefined()
  unmount()
  client.clear()
})

it.each([
  { source: "foreground speeds", foregroundSpeeds: { dl: 5, up: 6 }, initialTitle: "D: 5 B/s U: 6 B/s" },
  { source: "cached speeds", foregroundSpeeds: undefined, initialTitle: "D: 1 B/s U: 2 B/s" },
])("uses fresh REST speeds after a visible disconnect with $source", async ({ foregroundSpeeds, initialTitle }) => {
  let resolveFetch: (value: { dl_info_speed: number; up_info_speed: number }) => void = () => {}
  mocks.getTransferInfo.mockImplementation(() => new Promise(resolve => { resolveFetch = resolve }))

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["transfer-info", 1], { dl_info_speed: 1, up_info_speed: 2 })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result, rerender, unmount } = renderHook(() => useTitleBarSpeeds({
    instanceId: 1,
    foregroundSpeeds,
  }), { wrapper })

  expect(result.current).toBe(initialTitle)
  mocks.streamState.connected = false
  rerender()

  await waitFor(() => expect(mocks.getTransferInfo).toHaveBeenCalledWith(1))
  resolveFetch({ dl_info_speed: 7, up_info_speed: 8 })
  await waitFor(() => expect(result.current).toBe("D: 7 B/s U: 8 B/s"))

  unmount()
  client.clear()
})

it.each([
  { visibility: "visible throughout", returnFromHidden: false },
  { visibility: "returned from a hidden tab", returnFromHidden: true },
])("uses a recovered stream speed after a stalled REST response when $visibility", async ({ returnFromHidden }) => {
  let resolveFetch: (value: { dl_info_speed: number; up_info_speed: number }) => void = () => {}
  mocks.getTransferInfo.mockImplementation(() => new Promise(resolve => { resolveFetch = resolve }))

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(["transfer-info", 1], { dl_info_speed: 1, up_info_speed: 2 })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const { result, rerender, unmount } = renderHook(() => useTitleBarSpeeds({
    instanceId: 1,
  }), { wrapper })

  expect(result.current).toBe("D: 1 B/s U: 2 B/s")
  mocks.streamState.dataStalled = true
  rerender()
  await waitFor(() => expect(mocks.getTransferInfo).toHaveBeenCalledWith(1))

  resolveFetch({ dl_info_speed: 3, up_info_speed: 4 })
  await waitFor(() => expect(result.current).toBe("D: 3 B/s U: 4 B/s"))

  if (returnFromHidden) {
    mocks.visibility.isHidden = true
    mocks.visibility.isHiddenDelayed = true
    mocks.visibility.isVisible = false
    rerender()

    mocks.visibility.isHidden = false
    mocks.visibility.isHiddenDelayed = false
    mocks.visibility.isVisible = true
    rerender()
  }

  mocks.streamState.dataStalled = false
  act(() => {
    mocks.onStreamMessage?.({ data: { serverState: { dl_info_speed: 7, up_info_speed: 8 } } } as TorrentStreamPayload)
    rerender()
  })
  await waitFor(() => expect(result.current).toBe("D: 7 B/s U: 8 B/s"))

  unmount()
  client.clear()
})

it.each([
  ["a stalled view", { dataStalled: true }, 1, 2],
  ["a server stream-error", { connected: false, error: "instance unreachable: connection refused" }, 1, 1],
  ["a client-side connection error", { connected: false, error: STREAM_ERROR_DISCONNECTED }, 4, 11],
] as const)("polls the speeds at the stream fallback interval for %s", async (_name, state, callsAt9s, callsAt30s) => {
  vi.useFakeTimers()
  try {
    Object.assign(mocks.streamState, state)
    mocks.getTransferInfo.mockResolvedValue({ dl_info_speed: 1, up_info_speed: 2 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { unmount } = renderHook(() => useTitleBarSpeeds({ instanceId: 1 }), { wrapper })

    await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
    expect(mocks.getTransferInfo).toHaveBeenCalledTimes(callsAt9s)
    await act(async () => { await vi.advanceTimersByTimeAsync(21000) })
    expect(mocks.getTransferInfo).toHaveBeenCalledTimes(callsAt30s)
    unmount()
    client.clear()
  } finally {
    vi.useRealTimers()
  }
})

function renderPausedTitle() {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const view = renderHook(() => useTitleBarSpeeds({ instanceId: 1 }), { wrapper })
  const setHidden = (hidden: boolean) => {
    focusManager.setFocused(!hidden)
    Object.assign(mocks.visibility, { isHidden: hidden, isHiddenDelayed: hidden, isVisible: !hidden })
    mocks.streamState.connected = false
    view.rerender()
  }
  return { ...view, client, setHidden }
}

it("shows newer stream speeds, then polled speeds, in a hidden tab without a stream, and keeps them on return", async () => {
  vi.useFakeTimers()
  try {
    mocks.getTransferInfo.mockResolvedValue({ dl_info_speed: 1, up_info_speed: 1 })
    const { result, setHidden, unmount, client } = renderPausedTitle()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    act(() => mocks.onStreamMessage?.({ data: { serverState: { dl_info_speed: 9, up_info_speed: 9 } } } as TorrentStreamPayload))

    let answer: (value: { dl_info_speed: number; up_info_speed: number }) => void = () => {}
    mocks.getTransferInfo.mockImplementation(() => new Promise(resolve => { answer = resolve }))
    act(() => setHidden(true))
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(result.current).toBe("D: 9 B/s U: 9 B/s")

    await act(async () => { answer({ dl_info_speed: 4, up_info_speed: 4 }); await vi.advanceTimersByTimeAsync(0) })
    expect(result.current).toBe("D: 4 B/s U: 4 B/s")

    act(() => setHidden(false))
    expect(result.current).toBe("D: 4 B/s U: 4 B/s")
    unmount()
    client.clear()
  } finally {
    focusManager.setFocused(undefined)
    vi.useRealTimers()
  }
})

it("polls a hidden tab again 30 seconds after a failed poll", async () => {
  vi.useFakeTimers()
  try {
    mocks.getTransferInfo.mockRejectedValueOnce(new Error("unreachable")).mockResolvedValue({ dl_info_speed: 3, up_info_speed: 3 })
    const { result, setHidden, unmount, client } = renderPausedTitle()
    act(() => setHidden(true))
    await act(async () => { await vi.advanceTimersByTimeAsync(27_000) })
    expect(mocks.getTransferInfo).toHaveBeenCalledTimes(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(9000) })
    expect(result.current).toBe("D: 3 B/s U: 3 B/s")
    unmount()
    client.clear()
  } finally {
    focusManager.setFocused(undefined)
    vi.useRealTimers()
  }
})
