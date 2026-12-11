/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it } from "vitest"

import { KeyboardShortcutsSettings } from "@/components/settings/KeyboardShortcutsSettings"
import { instancesKey } from "@/hooks/useInstances"
import i18n, { ensureNamespaces } from "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import type { Platform } from "@/lib/shortcuts/press"
import type { InstanceResponse } from "@/types"

const makeInstance = (id: number, name: string): InstanceResponse => ({
  id, name, host: `http://127.0.0.1:${8080 + id}`, username: "admin", tlsSkipVerify: false,
  isActive: true, connected: true, connectionStatus: "connected", sortOrder: id,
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

function renderPage(platform: Platform = "other", instances: InstanceResponse[] = []) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  queryClient.setQueryData(instancesKey, instances)
  return render(
    <QueryClientProvider client={queryClient}>
      <KeyboardShortcutsSettings platform={platform} />
    </QueryClientProvider>
  )
}

function settle(initial: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(initial)) {
    localStorage.setItem(key, value)
  }
  seedAndMarkReady(initial)
}

const stored = (...added: string[]) => JSON.stringify({ added, removed: [] })
const searchField = () => screen.getByRole("textbox", { name: "Search by command, group, or key" })
const groupTrigger = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) })
async function search(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.clear(searchField())
  await user.paste(text)
}
const queryGroupTrigger = (name: string) => screen.queryByRole("button", { name: new RegExp(`^${name}\\b`) })
const rowNames = (listName: string) =>
  within(screen.getByRole("list", { name: listName }))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("span")?.textContent)

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  resetShortcutListenerForTests()
})

describe("KeyboardShortcutsSettings search", () => {
  it("shows only the rows that match, opens their groups, and counts the matches", async () => {
    settle()
    const user = userEvent.setup()
    renderPage()
    await user.click(groupTrigger("Instances"))

    await user.type(searchField(), "dash")

    expect(groupTrigger("Navigation").getAttribute("aria-expanded")).toBe("true")
    expect(within(groupTrigger("Navigation")).getByText("1 of 10")).toBeTruthy()
    expect(rowNames("Navigation")).toEqual(["Open Dashboard"])
    expect(queryGroupTrigger("Instances")).toBeNull()
    expect(queryGroupTrigger("Fixed keys")).toBeNull()

    await user.click(groupTrigger("Navigation"))
    expect(rowNames("Navigation")).toEqual(["Open Dashboard"])
    await user.clear(searchField())
    expect(groupTrigger("Navigation").getAttribute("aria-expanded")).toBe("false")
    expect(groupTrigger("Instances").getAttribute("aria-expanded")).toBe("true")
  })

  it("matches a group name, where a Command works, and every word of the search", async () => {
    settle()
    const user = userEvent.setup()
    renderPage()

    await search(user, "navigation set")
    expect(rowNames("Navigation")).toEqual(["Open Settings"])

    await search(user, "torrent list")
    expect(queryGroupTrigger("Navigation")).toBeNull()
    expect(within(groupTrigger("Fixed keys")).getByText("7 of 8")).toBeTruthy()
    expect(rowNames("Fixed keys")).not.toContain("Open the palette")

    await search(user, "SÉTTINGS")
    expect(rowNames("Navigation")).toEqual(["Open Settings"])
  })

  it("finds the fixed key of the palette by ctrl k and by cmd k", async () => {
    settle()
    const user = userEvent.setup()
    renderPage("mac")

    for (const query of ["ctrl k", "cmd k", "⌘K"]) {
      await search(user, query)
      expect(rowNames("Fixed keys")).toContain("Open the palette")
      expect(rowNames("Fixed keys")).not.toContain("Move one row")
    }
  })

  it("finds a Command by its Shortcut as shown and by the English key names", async () => {
    settle({ "qui-shortcut:nav.statistics": stored("mod+shift+y") })
    const user = userEvent.setup()
    renderPage("other")

    await search(user, "Ctrl+Shift+Y")
    expect(rowNames("Navigation")).toEqual(["Open Statistics"])

    await search(user, "cmd shift y")
    expect(rowNames("Navigation")).toEqual(["Open Statistics"])
  })

  it("matches an instance by its name and by its position", async () => {
    settle()
    const user = userEvent.setup()
    renderPage("other", [makeInstance(1, "Seedbox"), makeInstance(2, "Home NAS")])

    await search(user, "seedbox")
    expect(rowNames("Instances")).toEqual(["Open Seedbox"])

    await search(user, "open instance 2")
    expect(rowNames("Instances")).toEqual(["Open Home NAS"])

    await search(user, "seedbox nas")
    expect(screen.getByText("No command or key matches “seedbox nas”.")).toBeTruthy()
  })

  it("matches the name of a position in a locale that words it apart from the instance row", async () => {
    settle()
    const user = userEvent.setup()
    await ensureNamespaces(["common", "settings"], "cs")
    await i18n.changeLanguage("cs")
    try {
      renderPage("other", [makeInstance(1, "Seedbox")])
      await user.click(screen.getByRole("textbox", { name: "Hledat podle příkazu, skupiny nebo klávesy" }))
      await user.paste("instanci 1")
      expect(rowNames("Instance")).toEqual(["Otevřít Seedbox"])
    } finally {
      await i18n.changeLanguage("en")
    }
  })

  it("matches the middle of a Chinese name and a Korean noun with a particle", async () => {
    settle()
    const user = userEvent.setup()
    await ensureNamespaces(["common", "settings"], "zh-CN")
    await ensureNamespaces(["common", "settings"], "ko")
    try {
      await i18n.changeLanguage("zh-CN")
      const { unmount } = renderPage("other")
      await user.click(screen.getByRole("textbox", { name: "按命令、分组或按键搜索" }))
      await user.paste("仪表盘")
      expect(rowNames("导航")).toEqual(["打开仪表盘"])
      unmount()

      await i18n.changeLanguage("ko")
      renderPage("other")
      await user.click(screen.getByRole("textbox", { name: "명령, 그룹 또는 키로 검색" }))
      await user.paste("필드")
      expect(rowNames("고정 키")).toEqual(["검색 필드로 포커스 이동"])
    } finally {
      await i18n.changeLanguage("en")
    }
  })

  it("shows one line without a match, and Clear search brings back the groups as the user left them", async () => {
    settle()
    const user = userEvent.setup()
    renderPage()
    await user.click(groupTrigger("Instances"))

    await search(user, "zzz")
    expect(screen.getByText("No command or key matches “zzz”.")).toBeTruthy()
    expect(queryGroupTrigger("Navigation")).toBeNull()

    const noMatchLine = screen.getByText("No command or key matches “zzz”.").parentElement
    if (!noMatchLine) throw new Error("Expected the line of a search without a match")
    await user.click(within(noMatchLine).getByRole("button", { name: "Clear search" }))

    expect((searchField() as HTMLInputElement).value).toBe("")
    expect(document.activeElement).toBe(searchField())
    expect(groupTrigger("Navigation").getAttribute("aria-expanded")).toBe("false")
    expect(groupTrigger("Instances").getAttribute("aria-expanded")).toBe("true")
    expect(groupTrigger("Fixed keys").getAttribute("aria-expanded")).toBe("false")
  })

  it("keeps a row that the user changes until focus leaves it", async () => {
    settle({ "qui-shortcut:nav.dashboard": stored("mod+shift+x") })
    const user = userEvent.setup()
    renderPage("other")

    await search(user, "shift x")
    expect(rowNames("Navigation")).toEqual(["Open Dashboard"])

    await user.click(screen.getByRole("button", { name: "Remove Ctrl+Shift+X" }))
    expect(rowNames("Navigation")).toEqual(["Open Dashboard"])
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))

    await user.click(searchField())
    expect(queryGroupTrigger("Navigation")).toBeNull()
  })

  it("keeps a row through the Move it here question", async () => {
    settle({
      "qui-shortcut:nav.dashboard": stored("mod+shift+x"),
      "qui-shortcut:nav.statistics": stored("g"),
    })
    const user = userEvent.setup()
    renderPage("other")

    await search(user, "shift x")
    await user.click(screen.getByRole("button", { name: "Change Ctrl+Shift+X for Open Dashboard" }))
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), {
      key: "g",
      code: "KeyG",
    })
    await user.click(await screen.findByRole("button", { name: "Move it here" }))

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change G for Open Dashboard" }))
    )
    expect(rowNames("Navigation")).toEqual(["Open Dashboard"])
  })

  it("records a key on a filtered list and announces it in the status line", async () => {
    settle()
    const user = userEvent.setup()
    renderPage("other")

    await user.type(searchField(), "dash")
    await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
    expect(screen.getByRole("status").textContent).toContain("Recording shortcut for Open Dashboard")

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), {
      key: "g",
      code: "KeyG",
    })

    expect(screen.getByRole("status").textContent).toBe("Recorded G for Open Dashboard.")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change G for Open Dashboard" }))
    expect(rowNames("Navigation")).toEqual(["Open Dashboard"])
  })
})
