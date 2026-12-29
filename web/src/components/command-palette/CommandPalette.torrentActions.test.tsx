/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { LayoutRouteProvider, useLayoutRoute } from "@/contexts/LayoutRouteContext"
import { TorrentSelectionProvider, useTorrentSelectionContext } from "@/contexts/TorrentSelectionContext"
import { useCommandOwner } from "@/hooks/useCommandOwner"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady, writeClientSetting } from "@/lib/client-settings"
import { TORRENT_ACTION_COMMANDS, type OwnerCommandId, type TorrentActionCommandId } from "@/lib/shortcuts/commands"
import { shortcutSettingKey } from "@/lib/shortcuts/effective-set"
import { resetShortcutListenerForTests, type CommandHandler } from "@/lib/shortcuts/listener"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { makeTorrent } from "@/test/mockTorrent"
import type { Torrent } from "@/types"
import { useLayoutEffect } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CommandPalette } from "./CommandPalette"
import { openCommandPalette } from "./open"

const destinations = vi.hoisted(() => ({ openDashboard: () => {} }))
vi.mock("./useDestinations", async () => {
  const { LayoutDashboard } = await import("lucide-react")
  const groups = [{ id: "pages", label: "Pages", entries: [{ id: "page.dashboard", label: "Dashboard", icon: LayoutDashboard, run: () => destinations.openDashboard() }] }]
  return { useDestinations: () => groups }
})
vi.mock("./useTorrentResults", () => {
  const results = { entries: [], noMatch: false }
  return { useTorrentResults: () => results }
})

interface Scenario {
  onTorrentList?: boolean
  count?: number
  loaded?: Torrent[]
  runnable: readonly TorrentActionCommandId[]
  run?: (id: TorrentActionCommandId) => void
}

function handlersFor<Id extends TorrentActionCommandId>(ids: readonly Id[], scenario: Scenario): Record<Id, CommandHandler> {
  return Object.fromEntries(ids.map(id => [id, {
    canRun: () => scenario.runnable.includes(id),
    run: () => scenario.run?.(id),
  }])) as Record<Id, CommandHandler>
}

const BULK_IDS = TORRENT_ACTION_COMMANDS.filter(command => command.owner === "bulk-actions").map(command => command.id) as OwnerCommandId<"bulk-actions">[]
const ENTRY_IDS = TORRENT_ACTION_COMMANDS.filter(command => command.owner === "torrent-list").map(command => command.id) as OwnerCommandId<"torrent-list">[]

const NONE_LOADED: Torrent[] = []

function TorrentList({ scenario }: { scenario: Scenario }) {
  const { setLayoutRouteState } = useLayoutRoute()
  const { publishSummary } = useTorrentSelectionContext()
  const { onTorrentList = true, count = 0, loaded = NONE_LOADED } = scenario
  useLayoutEffect(() => {
    setLayoutRouteState({ showInstanceControls: onTorrentList, instanceId: 1 })
  }, [onTorrentList, setLayoutRouteState])
  useLayoutEffect(() => {
    publishSummary({
      actionTarget: { kind: "ticks", hashes: loaded.map(torrent => torrent.hash), count, previewTorrents: loaded },
      totalSize: 0,
      excludedSize: 0,
      instanceId: 1,
      listFacts: { isCrossInstance: false, isSwitching: false, allowSubcategories: false, sortField: "added_on", sortOrder: "desc" },
    })
  }, [count, loaded, publishSummary])
  useCommandOwner("bulk-actions", handlersFor(BULK_IDS, scenario))
  useCommandOwner("torrent-list", handlersFor(ENTRY_IDS, scenario))
  return null
}

function renderPalette(scenario: Scenario) {
  const tree = (next: Scenario) => (
    <TooltipProvider>
      <LayoutRouteProvider>
        <TorrentSelectionProvider>
          <TorrentList scenario={next} />
          <CommandPalette />
        </TorrentSelectionProvider>
      </LayoutRouteProvider>
    </TooltipProvider>
  )
  const view = render(tree(scenario))
  act(() => openCommandPalette())
  return { rerender: (next: Scenario) => view.rerender(tree(next)) }
}

function palette() {
  return document.querySelector<HTMLElement>("[data-command-palette]")
}

function type(text: string) {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: text } })
}

function rowNames(rows = screen.queryAllByRole("option").filter(row => row.id.includes("-command."))) {
  return rows.map(row => row.querySelector(".font-medium")?.textContent)
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
  localStorage.clear()
  _resetClientSettingsForTests()
  seedAndMarkReady({})
})

afterEach(() => {
  resetShortcutListenerForTests()
})

describe("torrent actions in the command palette", () => {
  it("lists each torrent action that can run, with the count and its first key", () => {
    writeClientSetting(shortcutSettingKey("torrent.pause"), { added: ["p", "shift+p"], removed: [] })
    renderPalette({ count: 3, runnable: ["torrent.pause", "torrent.delete", "torrent.copy-hash", "torrent.copy-infohash-v2", "torrent.copy-qbittorrent-id"] })

    const group = screen.getByRole("group", { name: "Torrent actions" })
    expect(within(group).getAllByRole("option").map(row => row.querySelector(".font-medium")?.textContent)).toEqual(["Pause", "Delete", "Copy Info Hash v1", "Copy Info Hash v2", "Copy Torrent ID (qBittorrent)"])
    const pause = within(group).getByRole("option", { name: /Pause/ })
    expect(pause.textContent).toBe("Pause3 torrentsP")
    expect(within(group).getByRole("option", { name: /Delete/ }).textContent).toBe("Delete3 torrentsDelete")
  })

  it("finds no row for an action that cannot run, and lists none with nothing ticked", () => {
    const { rerender } = renderPalette({ count: 3, runnable: ["torrent.pause"] })
    type("rename")
    expect(rowNames()).toEqual([])

    rerender({ count: 0, runnable: [] })
    type("")
    expect(screen.queryByRole("group", { name: "Torrent actions" })).toBeNull()
  })

  it("lists no torrent action off a torrent list", () => {
    renderPalette({ onTorrentList: false, count: 3, runnable: ["torrent.pause"] })
    type("pau")
    expect(rowNames()).toEqual([])
  })

  it("matches the start of a word in the name", () => {
    renderPalette({ count: 1, runnable: ["torrent.pause", "torrent.cancel-scheduled-delete", "torrent.delete"] })
    type("ause")
    expect(rowNames()).toEqual([])
    type("del")
    expect(rowNames()).toEqual(["Delete", "Cancel scheduled delete"])
  })

  describe("shows the switch rows that the right-click menu shows", () => {
    const SWITCHES: TorrentActionCommandId[] = [
      "torrent.resume", "torrent.pause", "torrent.force-start-on", "torrent.force-start-off",
      "torrent.sequential-download-on", "torrent.sequential-download-off", "torrent.auto-tmm-on", "torrent.auto-tmm-off",
    ]
    const running = makeTorrent({ hash: "a".repeat(40), state: "uploading", force_start: false, seq_dl: false, auto_tmm: true })
    const stopped = makeTorrent({ hash: "b".repeat(40), state: "stoppedUP", force_start: true, seq_dl: true, auto_tmm: false })

    it.each([
      ["running torrents", 2, [running, { ...running, hash: "c".repeat(40) }], ["Pause", "Force Start", "Enable Sequential Download", "Disable TMM"]],
      ["stopped torrents", 1, [stopped], ["Resume", "Disable Force Start", "Disable Sequential Download", "Enable TMM"]],
      ["a mix", 2, [running, stopped], ["Resume", "Pause", "Force Start", "Disable Force Start", "Enable Sequential Download", "Disable Sequential Download", "Enable TMM", "Disable TMM"]],
      ["rows that are not loaded", 3, [running], ["Resume", "Pause", "Force Start", "Disable Force Start", "Enable Sequential Download", "Disable Sequential Download", "Enable TMM", "Disable TMM"]],
    ] as const)("for %s", (_, count, loaded, names) => {
      renderPalette({ count, loaded: [...loaded], runnable: SWITCHES })
      expect(rowNames()).toEqual(names)
    })
  })

  it("follows the selection and the owners while the palette is open", () => {
    const scenario: Scenario = { count: 3, runnable: ["torrent.pause", "torrent.rename"] }
    const { rerender } = renderPalette(scenario)
    expect(rowNames()).toEqual(["Pause", "Rename Torrent"])

    rerender({ count: 3, runnable: ["torrent.pause"] })
    expect(rowNames()).toEqual(["Pause"])

    rerender({ count: 1, runnable: ["torrent.pause"] })
    expect(screen.getByRole("option", { name: /Pause/ }).textContent).toBe("Pause1 torrent")
  })

  it("keeps the first page as the row that Enter opens before any typing", () => {
    const run = vi.fn()
    destinations.openDashboard = vi.fn()
    renderPalette({ count: 3, runnable: ["torrent.resume", "torrent.pause"], run })
    expect(rowNames(screen.getAllByRole("option"))).toEqual(["Dashboard", "Resume", "Pause"])
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })

    expect(destinations.openDashboard).toHaveBeenCalledOnce()
    expect(run).not.toHaveBeenCalled()
  })

  it("runs a row on Enter only after the palette has left the screen", async () => {
    const runs: { id: TorrentActionCommandId; paletteShown: boolean }[] = []
    renderPalette({ count: 3, runnable: ["torrent.pause", "torrent.delete"], run: id => runs.push({ id, paletteShown: palette() !== null }) })
    type("pau")
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
    expect(runs).toEqual([])

    await waitFor(() => expect(runs).toEqual([{ id: "torrent.pause", paletteShown: false }]))
  })

  it.each([
    ["torrent.copy-hash", "hash"],
    ["torrent.copy-infohash-v2", "v2"],
    ["torrent.copy-qbittorrent-id", "qbittorrent"],
  ] as const)("copies with %s as the direct answer to Enter, before the palette closes", async (id, query) => {
    const runs: { id: TorrentActionCommandId; paletteShown: boolean }[] = []
    renderPalette({ count: 1, runnable: [id], run: id => runs.push({ id, paletteShown: palette() !== null }) })
    type(query)
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
    expect(runs).toEqual([{ id, paletteShown: true }])

    await waitFor(() => expect(palette()).toBeNull())
    expect(runs).toHaveLength(1)
  })

  it("runs nothing when the action stopped running before the palette left", async () => {
    const run = vi.fn()
    const scenario: Scenario = { count: 1, runnable: ["torrent.delete"], run }
    renderPalette(scenario)
    type("delete")
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" })
    scenario.runnable = []

    await waitFor(() => expect(palette()).toBeNull())
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    expect(run).not.toHaveBeenCalled()
  })
})
