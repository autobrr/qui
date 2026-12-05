/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient } from "@tanstack/react-query"
import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  authMode: "builtin",
  getApiKeys: vi.fn(() => Promise.resolve([])),
  getActiveTrackers: vi.fn(() => Promise.resolve({})),
}))

vi.mock("@/lib/api", () => ({
  apiRequest: () => Promise.resolve({ port: 0 }),
  api: {
    getApplicationInfo: () => Promise.resolve({ authMode: mocks.authMode }),
    getApiKeys: mocks.getApiKeys,
    getActiveTrackers: mocks.getActiveTrackers,
    listTrackerCustomizations: () => Promise.resolve([]),
    getUpdateChannel: () => Promise.resolve({ channel: "stable" }),
    getTransferHistorySettingsStatus: () => Promise.resolve({ enabled: true }),
    getMcpSettings: () => Promise.resolve({ enabled: false }),
    getLogFiles: () => Promise.resolve([]),
    getLogSettings: () => Promise.resolve({ level: "INFO" }),
    getTorznabSearchCacheStats: () => Promise.resolve({ enabled: true, ttlMinutes: 1440 }),
    listTorznabIndexers: () => Promise.resolve([]),
  },
}))

import { prefetchSettingsSection } from "./settings-prefetch"

describe("prefetchSettingsSection", () => {
  it("loads the API keys only when qui has built-in auth", async () => {
    mocks.authMode = "disabled"
    const off = new QueryClient()
    prefetchSettingsSection(off, "api")
    await vi.waitFor(() => expect(off.getQueryData(["application-info"])).toBeTruthy())
    expect(off.getQueryState(["apiKeys"])).toBeUndefined()

    mocks.authMode = "builtin"
    const on = new QueryClient()
    prefetchSettingsSection(on, "api")
    await vi.waitFor(() => expect(on.getQueryData(["apiKeys"])).toEqual([]))
  })

  it.each([
    ["application", [["application-info"], ["update-channel"]]],
    ["statistics", [["transfer-history", "settings-status"]]],
    ["mcp", [["mcp-settings"]]],
    ["logs", [["log-settings"], ["log-files"]]],
    ["search-cache", [["torznab", "search-cache", "stats"]]],
    ["shares", [["shares", "settings"]]],
    ["indexers", [["torznab", "indexers"]]],
  ] as const)("loads what the %s tab reads on open", async (tab, keys) => {
    const client = new QueryClient()
    prefetchSettingsSection(client, tab)
    for (const key of keys) {
      await vi.waitFor(() => expect(client.getQueryState(key)?.status).toBe("success"))
    }
  })

  it("loads the trackers of the active instances for the Trackers tab", async () => {
    const client = new QueryClient()
    client.setQueryData(["instances"], [{ id: 1, isActive: true }, { id: 2, isActive: false }])
    prefetchSettingsSection(client, "trackers")

    await vi.waitFor(() => expect(client.getQueryData(["tracker-customizations"])).toEqual([]))
    expect(mocks.getActiveTrackers).toHaveBeenCalledTimes(1)
    expect(mocks.getActiveTrackers).toHaveBeenCalledWith(1)
  })
})
