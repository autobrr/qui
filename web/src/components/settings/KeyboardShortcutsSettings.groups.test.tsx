/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it } from "vitest"

import { KeyboardShortcutsSettings } from "@/components/settings/KeyboardShortcutsSettings"
import { instancesKey } from "@/hooks/useInstances"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import type { InstanceResponse } from "@/types"

const makeInstance = (id: number, name: string, isActive = true): InstanceResponse => ({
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

function renderPage(instances: InstanceResponse[] = []) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  queryClient.setQueryData(instancesKey, instances)
  const result = render(
    <QueryClientProvider client={queryClient}>
      <KeyboardShortcutsSettings platform="other" />
    </QueryClientProvider>
  )
  return { ...result, queryClient }
}

function groupTrigger(name: string): HTMLButtonElement {
  const button = screen.getByRole("button", { name: new RegExp(`^${name}\\b`) })
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Expected button trigger for ${name}`)
  }
  return button
}

function settle(initial: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(initial)) {
    localStorage.setItem(key, value)
  }
  seedAndMarkReady(initial)
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  resetShortcutListenerForTests()
})

describe("KeyboardShortcutsSettings folded groups and instances", () => {
  it("starts folded, opens several groups, previews active keys, and folds again on remount", async () => {
    settle({
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }),
      "qui-shortcut:nav.statistics": JSON.stringify({ added: ["s"], removed: [] }),
      "qui-shortcut:nav.search": JSON.stringify({ added: ["f"], removed: [] }),
      "qui-shortcut:nav.cross-seed": JSON.stringify({ added: ["c"], removed: [] }),
      "qui-shortcut:nav.automations": JSON.stringify({ added: ["a"], removed: [] }),
      "qui-shortcut:nav.transfers": JSON.stringify({ added: ["t"], removed: [] }),
    })
    const user = userEvent.setup()
    const { unmount } = renderPage([makeInstance(1, "Seedbox"), makeInstance(2, "Home NAS")])

    const navButton = groupTrigger("Navigation")
    const instButton = groupTrigger("Instances")
    const fixedButton = groupTrigger("Fixed keys")
    expect(navButton.getAttribute("aria-expanded")).toBe("false")
    expect(instButton.getAttribute("aria-expanded")).toBe("false")
    expect(fixedButton.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByRole("list", { name: "Navigation" })).toBeNull()

    expect(within(navButton).getByText("10")).toBeTruthy()
    expect(within(navButton).getByText("G")).toBeTruthy()
    expect(within(navButton).getByText("S")).toBeTruthy()
    expect(within(navButton).getByText("F")).toBeTruthy()
    expect(within(navButton).getByText("C")).toBeTruthy()
    expect(within(navButton).getByText("+2")).toBeTruthy()
    expect(within(navButton).getByText("6 keys")).toBeTruthy()
    expect(within(fixedButton).queryByText("Ctrl+K")).toBeNull()

    await user.click(navButton)
    await user.click(fixedButton)
    expect(navButton.getAttribute("aria-expanded")).toBe("true")
    expect(fixedButton.getAttribute("aria-expanded")).toBe("true")

    const fixedList = screen.getByRole("list", { name: "Fixed keys" })
    expect(within(fixedList).getAllByRole("listitem")).toHaveLength(8)
    expect(within(fixedList).queryAllByRole("button")).toHaveLength(0)
    expect(within(fixedList).getByText("Everywhere")).toBeTruthy()
    expect(within(fixedList).getAllByText("Torrent list")).toHaveLength(7)

    unmount()
    renderPage()
    expect(groupTrigger("Navigation").getAttribute("aria-expanded")).toBe("false")
    expect(groupTrigger("Fixed keys").getAttribute("aria-expanded")).toBe("false")
  })

  it("shows real instance names in sidebar order, hides vacant slots unless holding a key, and gates Open Unified", async () => {
    settle({
      "qui-shortcut:instance.5": JSON.stringify({ added: ["5"], removed: [] }),
    })
    const user = userEvent.setup()
    const { queryClient, unmount } = renderPage([
      makeInstance(10, "Seedbox"),
      makeInstance(20, "Disabled", false),
      makeInstance(30, "Home NAS"),
      makeInstance(40, "Archive"),
    ])

    await user.click(groupTrigger("Instances"))
    const list = screen.getByRole("list", { name: "Instances" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(5)
    expect(within(list).getByText("Open Seedbox")).toBeTruthy()
    expect(within(list).getByText("Instance 1")).toBeTruthy()
    expect(within(list).getByText("Open Home NAS")).toBeTruthy()
    expect(within(list).getByText("Instance 2")).toBeTruthy()
    expect(within(list).getByText("Open Archive")).toBeTruthy()
    expect(within(list).getByText("Instance 3")).toBeTruthy()
    expect(within(list).getByText("Open instance 5")).toBeTruthy()
    expect(within(list).getByText("No instance")).toBeTruthy()
    expect(within(list).getByText("Open Unified")).toBeTruthy()
    expect(within(list).queryByText("Open Disabled")).toBeNull()
    expect(within(list).queryByText("Open instance 4")).toBeNull()

    await user.click(within(list).getByRole("button", { name: "Remove 5" }))
    expect(within(list).queryByText("Open instance 5")).toBeNull()
    expect(within(list).getAllByRole("listitem")).toHaveLength(4)

    queryClient.setQueryData(instancesKey, [
      makeInstance(40, "Archive"),
      makeInstance(10, "Seedbox"),
      makeInstance(30, "Home NAS"),
    ])
    await waitFor(() => {
      const rows = within(list).getAllByRole("listitem")
      expect(rows[0]?.textContent).toContain("Open Archive")
      expect(rows[0]?.textContent).toContain("Instance 1")
      expect(rows[1]?.textContent).toContain("Open Seedbox")
      expect(rows[1]?.textContent).toContain("Instance 2")
    })

    unmount()
    const singleRender = renderPage([makeInstance(10, "Seedbox")])
    await user.click(groupTrigger("Instances"))
    const singleList = screen.getByRole("list", { name: "Instances" })
    expect(within(singleList).getAllByRole("listitem")).toHaveLength(1)
    expect(within(singleList).queryByText("Open Unified")).toBeNull()

    singleRender.unmount()
    renderPage([])
    await user.click(groupTrigger("Instances"))
    expect(screen.getByText("No active instances.")).toBeTruthy()
  })
})
