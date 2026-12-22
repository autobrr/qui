/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import { resetShortcutListenerForTests } from "@/lib/shortcuts/listener"
import { writeStoredCommandShortcuts } from "@/lib/shortcuts/store"
import { stubPhone } from "@/test/stubPhone"
import type { TorrentCommand } from "./bulk-actions/useBulkActionCommands"
import { CommandEntry } from "./CommandEntry"

const command: TorrentCommand = { availability: { canRun: true }, canRun: () => true, run: () => {} }
const commands = { "torrent.delete": command, "torrent.pause": command, "torrent.top-priority": command }

function openContextMenu() {
  render(
    <ContextMenu>
      <ContextMenuTrigger>row</ContextMenuTrigger>
      <ContextMenuContent>
        <CommandEntry commands={commands} id="torrent.delete">Delete</CommandEntry>
        <CommandEntry commands={commands} id="torrent.pause">Pause</CommandEntry>
      </ContextMenuContent>
    </ContextMenu>
  )
  fireEvent.contextMenu(screen.getByText("row"))
}

function menuHint(name: string): string | null | undefined {
  return screen.getByRole("menuitem", { name: new RegExp(`^${name}`) })
    .querySelector("[data-slot$=menu-shortcut]")?.textContent
}

function openTooltip() {
  render(
    <TooltipProvider>
      <CommandEntry type="button" label="Delete" commands={commands} id="torrent.delete">
        <span>icon</span>
      </CommandEntry>
    </TooltipProvider>
  )
  fireEvent.focus(screen.getByRole("button", { name: "Delete" }))
}

beforeEach(() => {
  const touchWindow: Window & { ontouchstart?: unknown } = window
  delete touchWindow.ontouchstart
  seedAndMarkReady({})
})

afterEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  resetShortcutListenerForTests()
  vi.unstubAllGlobals()
})

describe("CommandEntry key hint", () => {
  it("shows the first Shortcut of the Command at the right edge of a right-click menu entry, and none without a Shortcut", () => {
    stubPhone("desktop")
    openContextMenu()

    expect(menuHint("Delete")).toBe("Delete")
    expect(menuHint("Pause")).toBeUndefined()
  })

  it("shows the hint on a dropdown item", () => {
    stubPhone("desktop")
    writeStoredCommandShortcuts("torrent.top-priority", { added: ["mod+shift+arrowup"], removed: [] })
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Queue</DropdownMenuTrigger>
        <DropdownMenuContent>
          <CommandEntry type="dropdown" commands={commands} id="torrent.top-priority">Top Priority</CommandEntry>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    expect(menuHint("Top Priority")).toBe("Ctrl+Shift+Arrow Up")
  })

  it("shows the hint in the tooltip of a bar button", () => {
    stubPhone("desktop")
    openTooltip()

    expect(screen.getByRole("tooltip").textContent).toBe("Delete Delete")
  })

  it("shows a changed Shortcut at once", () => {
    stubPhone("desktop")
    openContextMenu()

    act(() => writeStoredCommandShortcuts("torrent.delete", { added: ["x"], removed: ["delete"] }))
    expect(menuHint("Delete")).toBe("Backspace")

    act(() => writeStoredCommandShortcuts("torrent.pause", { added: ["p"], removed: [] }))
    expect(menuHint("Pause")).toBe("P")
  })

  it("shows no hint with a coarse pointer, in the menu and in the tooltip", () => {
    stubPhone("tablet")
    openContextMenu()
    expect(menuHint("Delete")).toBeUndefined()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })

    openTooltip()
    expect(screen.getByRole("tooltip").textContent).toBe("Delete")
  })
})
