/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useFilterItemManagement } from "./useFilterItemManagement"

const mocks = vi.hoisted(() => ({
  instances: [{ id: 1, isActive: true }, { id: 2, isActive: true }],
  getTrackerURLs: vi.fn<(instanceId: number) => Promise<Array<{ url: string; count: number }>>>(),
  bulkAction: vi.fn<(instanceId: number, action: { trackerOldURL?: string; trackerNewURL?: string }) => Promise<void>>(),
}))

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@tanstack/react-query", () => ({ useMutation: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances }) }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstancesSupport: () => true }))
vi.mock("@/lib/api", () => ({ api: mocks }))

const http = "http://tracker.example.invalid/announce"
const https = "https://tracker.example.invalid/announce"
const https8443 = "https://tracker.example.invalid:8443/announce"

const scopes: Array<{ name: string; instanceId: number; instanceIds?: number[]; answers: Record<number, string[]> }> = [
  { name: "one instance", instanceId: 1, answers: { 1: [http, https, https8443] } },
  { name: "all instances", instanceId: 0, instanceIds: [1, 2], answers: { 1: [http, https8443], 2: [https] } },
]

beforeEach(() => {
  mocks.bulkAction.mockReset().mockResolvedValue(undefined)
})

describe("useFilterItemManagement", () => {
  it.each(scopes)("converts to the default HTTPS port when the tracker also uses 8443, in $name", async ({ instanceId, instanceIds, answers }) => {
    mocks.getTrackerURLs.mockImplementation(async (id) => answers[id].map(url => ({ url, count: 1 })))
    const { result } = renderHook(() => useFilterItemManagement({
      instanceId,
      instanceIds,
      subcategoriesEnabled: false,
      categories: {},
      tags: [],
    }))

    act(() => result.current.openTrackerEditor("tracker.example.invalid"))
    await waitFor(() => expect(result.current.dialogsProps.trackerURLs).toHaveLength(3))
    await act(() => result.current.dialogsProps.onConvertHttpToHttps())

    expect(mocks.bulkAction.mock.calls.map(([, action]) => [action.trackerOldURL, action.trackerNewURL])).toEqual([[http, https]])
  })

  it("converts nothing while the lookup of an instance has failed, and uses the complete list after a retry", async () => {
    const answers: Record<number, string[]> = { 1: [http, https8443], 2: [http, https] }
    mocks.getTrackerURLs.mockImplementation(async (id) => {
      if (id === 2) throw new Error("sync timed out")
      return answers[id].map(url => ({ url, count: 1 }))
    })
    const { result } = renderHook(() => useFilterItemManagement({
      instanceId: 0,
      instanceIds: [1, 2],
      subcategoriesEnabled: false,
      categories: {},
      tags: [],
    }))

    act(() => result.current.openTrackerEditor("tracker.example.invalid"))
    await waitFor(() => expect(result.current.dialogsProps.trackerURLs).toHaveLength(2))
    await act(() => result.current.dialogsProps.onConvertHttpToHttps())
    expect(mocks.bulkAction).not.toHaveBeenCalled()

    mocks.getTrackerURLs.mockImplementation(async (id) => answers[id].map(url => ({ url, count: 1 })))
    act(() => result.current.openTrackerEditor("tracker.example.invalid"))
    await waitFor(() => expect(result.current.dialogsProps.trackerURLs).toHaveLength(3))
    await act(() => result.current.dialogsProps.onConvertHttpToHttps())
    expect(mocks.bulkAction.mock.calls.map(([, action]) => [action.trackerOldURL, action.trackerNewURL])).toEqual([[http, https]])
  })
})
