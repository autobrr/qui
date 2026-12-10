/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { LayoutRouteProvider } from "@/contexts/LayoutRouteContext"
import { instancesKey } from "@/hooks/useInstances"
import { _resetClientSettingsForTests, writeClientSetting } from "@/lib/client-settings"
import { shortcutSettingKey } from "@/lib/shortcuts/effective-set"
import { resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import type { InstanceResponse } from "@/types"

const mockState = vi.hoisted(() => ({ navigate: vi.fn(), isDemo: false }))

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => mockState.navigate }))
vi.mock("@/lib/demo", () => ({ get isDemo() { return mockState.isDemo } }))

import { useAppShellShortcuts } from "./useAppShellShortcuts"

function Harness() {
  useAppShellShortcuts()
  return <input data-testid="search-field" type="text" />
}

const makeInstance = (id: number, name: string, isActive: boolean): InstanceResponse => ({
  id, name, host: `http://127.0.0.1:${8080 + id}`, username: "admin", tlsSkipVerify: false,
  isActive, connected: true, connectionStatus: "connected", sortOrder: id,
  useHardlinks: false, hardlinkBaseDir: "", hardlinkDirPreset: "flat", useReflinks: false,
  fallbackToRegularMode: false, hasLocalFilesystemAccess: false, hasDecryptionError: false,
  filesystemMode: "none",
  capabilities: { read: false, identity: false, trustedIdentity: false, write: false, content: false },
  reannounceSettings: {
    enabled: false, initialWaitSeconds: 15, reannounceIntervalSeconds: 7, maxAgeSeconds: 600,
    maxRetries: 50, aggressive: false, monitorAll: false, excludeCategories: false,
    categories: [], excludeTags: false, tags: [], excludeTrackers: false, trackers: [],
  },
})

function renderHarness(instances: InstanceResponse[] = []) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(instancesKey, instances)
  return render(
    <QueryClientProvider client={queryClient}>
      <LayoutRouteProvider><Harness /></LayoutRouteProvider>
    </QueryClientProvider>
  )
}

function dispatchKey(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

afterEach(() => {
  resetShortcutListenerForTests()
  localStorage.clear()
  _resetClientSettingsForTests()
  mockState.navigate.mockReset()
  mockState.isDemo = false
})

describe("useAppShellShortcuts", () => {
  it("opens Dashboard on g outside a field, types g in a field, and opens on mod+shift+d from a field", () => {
    writeClientSetting(shortcutSettingKey("nav.dashboard"), { added: ["g", "mod+shift+d"], removed: [] })
    writeClientSetting(shortcutSettingKey("nav.logs"), { added: ["l"], removed: [] })
    const { getByTestId } = renderHarness()
    const field = getByTestId("search-field")

    expect(dispatchKey(field, { key: "g", code: "KeyG" }).defaultPrevented).toBe(false)
    expect(mockState.navigate).not.toHaveBeenCalled()

    expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(true)
    expect(mockState.navigate).toHaveBeenLastCalledWith({ to: "/dashboard", search: {} })

    expect(dispatchKey(field, { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true)
    expect(mockState.navigate).toHaveBeenLastCalledWith({ to: "/dashboard", search: {} })

    expect(dispatchKey(document.body, { key: "l", code: "KeyL" }).defaultPrevented).toBe(true)
    expect(mockState.navigate).toHaveBeenLastCalledWith({ to: "/settings", search: { tab: "logs" } })
  })

  it("opens active instances in sidebar order and opens Unified only with multiple active instances", () => {
    writeClientSetting(shortcutSettingKey("instance.2"), { added: ["mod+2"], removed: [] })
    writeClientSetting(shortcutSettingKey("instance.unified"), { added: ["mod+0"], removed: [] })
    const single = renderHarness([makeInstance(10, "First", true), makeInstance(20, "Disabled", false)])

    expect(dispatchKey(document.body, { key: "2", code: "Digit2", ctrlKey: true }).defaultPrevented).toBe(true)
    expect(dispatchKey(document.body, { key: "0", code: "Digit0", ctrlKey: true }).defaultPrevented).toBe(true)
    expect(mockState.navigate).not.toHaveBeenCalled()

    single.unmount()
    renderHarness([makeInstance(10, "First", true), makeInstance(20, "Disabled", false), makeInstance(30, "Second", true)])

    expect(dispatchKey(document.body, { key: "2", code: "Digit2", ctrlKey: true }).defaultPrevented).toBe(true)
    expect(mockState.navigate).toHaveBeenLastCalledWith({ to: "/instances/$instanceId", params: { instanceId: "30" } })

    expect(dispatchKey(document.body, { key: "0", code: "Digit0", ctrlKey: true }).defaultPrevented).toBe(true)
    expect(mockState.navigate).toHaveBeenLastCalledWith({ to: "/instances" })
  })

  it("blocks page navigation commands in demo mode while keeping instance commands active", () => {
    mockState.isDemo = true
    writeClientSetting(shortcutSettingKey("nav.dashboard"), { added: ["g"], removed: [] })
    writeClientSetting(shortcutSettingKey("instance.1"), { added: ["mod+1"], removed: [] })
    renderHarness([makeInstance(1, "Demo", true)])

    expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(true)
    expect(mockState.navigate).not.toHaveBeenCalled()

    expect(dispatchKey(document.body, { key: "1", code: "Digit1", ctrlKey: true }).defaultPrevented).toBe(true)
    expect(mockState.navigate).toHaveBeenCalledWith({ to: "/instances/$instanceId", params: { instanceId: "1" } })
  })
})
