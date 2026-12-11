/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { _resetClientSettingsForTests, applyServerSettings, markClientSettingsUnavailable, seedAndMarkReady, writeClientSetting } from "@/lib/client-settings"
import { afterEach, describe, expect, it, vi } from "vitest"
import { COMMANDS, type CommandId } from "./commands"
import { shortcutSettingKey } from "./effective-set"
import {
  attachShortcutListener,
  isOverlayOpen,
  readFocusContext,
  registerCommandOwner,
  resetShortcutListenerForTests,
  setShortcutRecording,
  type CommandHandler,
  type OwnerHandlers
} from "./listener"

function makeHandlers(overrides: Partial<Record<CommandId, CommandHandler>> = {}) {
  const calls: CommandId[] = []
  const record: Record<string, CommandHandler> = {}
  for (const command of COMMANDS) {
    record[command.id] = overrides[command.id] ?? { canRun: () => true, run: () => calls.push(command.id) }
  }
  return { handlers: record as OwnerHandlers<"app-shell">, calls }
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
  document.body.innerHTML = ""
})

describe("attachShortcutListener", () => {
  it("runs no Command and never calls preventDefault for a press without a Shortcut", () => {
    const { handlers, calls } = makeHandlers()
    const unregister = registerCommandOwner("app-shell", handlers)
    const detach = attachShortcutListener({ getPlatform: () => "other", getOnTorrentList: () => true })
    try {
      for (const init of [
        { key: "g", code: "KeyG" },
        { key: "/", code: "Slash" },
        { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true },
        { key: "F4", code: "F4" },
        { key: "ArrowDown", code: "ArrowDown" },
      ]) {
        expect(dispatchKey(document.body, init).defaultPrevented).toBe(false)
      }
      expect(calls).toEqual([])
    } finally {
      detach()
      unregister()
    }
  })

  it("runs a stored Shortcut once, swallows repeats, leaves unbound presses untouched, and respects recorder switch", () => {
    writeClientSetting(shortcutSettingKey("nav.dashboard"), { added: ["g"], removed: [] })
    const { handlers, calls } = makeHandlers()
    const unregister = registerCommandOwner("app-shell", handlers)
    const detach = attachShortcutListener({ getPlatform: () => "other" })
    try {
      expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(true)
      expect(dispatchKey(document.body, { key: "g", code: "KeyG", repeat: true }).defaultPrevented).toBe(true)
      expect(dispatchKey(document.body, { key: "/", code: "Slash" }).defaultPrevented).toBe(false)
      expect(calls).toEqual(["nav.dashboard"])

      setShortcutRecording(true)
      expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(false)
      expect(calls).toEqual(["nav.dashboard"])

      setShortcutRecording(false)
      expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(true)
      expect(calls).toEqual(["nav.dashboard", "nav.dashboard"])
    } finally {
      detach()
      unregister()
    }
  })

  it("holds the default Shortcuts until the first read of the saved Shortcuts settles", () => {
    const { handlers, calls } = makeHandlers()
    const unregister = registerCommandOwner("app-shell", handlers)
    const detach = attachShortcutListener({ getPlatform: () => "other", getOnTorrentList: () => true })
    try {
      expect(dispatchKey(document.body, { key: "Backspace", code: "Backspace" }).defaultPrevented).toBe(false)
      const serverSettings = { [shortcutSettingKey("torrent.delete")]: JSON.stringify({ added: [], removed: ["backspace"] }) }
      applyServerSettings(serverSettings)
      seedAndMarkReady(serverSettings)
      expect(dispatchKey(document.body, { key: "Backspace", code: "Backspace" }).defaultPrevented).toBe(false)
      expect(dispatchKey(document.body, { key: "Delete", code: "Delete" }).defaultPrevented).toBe(true)
      expect(calls).toEqual(["torrent.delete"])
    } finally {
      detach()
      unregister()
    }
  })

  it("turns the default Shortcuts on when the saved Shortcuts cannot load", () => {
    const { handlers, calls } = makeHandlers()
    const unregister = registerCommandOwner("app-shell", handlers)
    const detach = attachShortcutListener({ getPlatform: () => "other", getOnTorrentList: () => true })
    try {
      expect(dispatchKey(document.body, { key: "F2", code: "F2" }).defaultPrevented).toBe(false)
      markClientSettingsUnavailable()
      expect(dispatchKey(document.body, { key: "F2", code: "F2" }).defaultPrevented).toBe(true)
      expect(calls).toEqual(["torrent.rename"])
    } finally {
      detach()
      unregister()
    }
  })

  it("applies server settings, drops fixed keys, swallows non-runnable Commands, and runs in bubble phase", () => {
    applyServerSettings({
      [shortcutSettingKey("nav.dashboard")]: JSON.stringify({ added: ["arrowdown", "g"], removed: [] }),
      [shortcutSettingKey("instance.2")]: JSON.stringify({ added: ["mod+2"], removed: [] }),
    })
    const cantRun = vi.fn()
    const { handlers, calls } = makeHandlers({
      "instance.2": { canRun: () => false, run: cantRun },
    })
    const unregister = registerCommandOwner("app-shell", handlers)
    const detach = attachShortcutListener({ getPlatform: () => "other" })
    const control = document.createElement("div")
    control.addEventListener("keydown", (event) => event.preventDefault())
    document.body.appendChild(control)
    try {
      expect(dispatchKey(document.body, { key: "ArrowDown", code: "ArrowDown" }).defaultPrevented).toBe(false)
      expect(dispatchKey(document.body, { key: "2", code: "Digit2", ctrlKey: true }).defaultPrevented).toBe(true)
      expect(cantRun).not.toHaveBeenCalled()
      expect(dispatchKey(control, { key: "g", code: "KeyG" }).defaultPrevented).toBe(true)
      expect(calls).toEqual([])
    } finally {
      detach()
      unregister()
    }
  })

  it("respects DOM fields, controls, overlays, and ignores tooltips and hover cards", () => {
    writeClientSetting(shortcutSettingKey("nav.dashboard"), { added: ["g", "mod+shift+d", "space"], removed: [] })
    const { handlers, calls } = makeHandlers()
    const unregister = registerCommandOwner("app-shell", handlers)
    const detach = attachShortcutListener({ getPlatform: () => "other" })
    const input = document.createElement("input")
    const button = document.createElement("button")
    document.body.append(input, button)
    try {
      expect(dispatchKey(input, { key: "g", code: "KeyG" }).defaultPrevented).toBe(false)
      expect(dispatchKey(input, { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true)
      expect(dispatchKey(button, { key: " ", code: "Space" }).defaultPrevented).toBe(false)
      expect(calls).toEqual(["nav.dashboard"])

      for (const html of [
        "<div role=\"tooltip\"></div>",
        "<div data-slot=\"hover-card-content\"></div>",
        "<div role=\"dialog\" data-state=\"closed\"></div>",
        "<div role=\"dialog\" style=\"display: none\"></div>",
        "<div style=\"display: none\"><div role=\"dialog\"></div></div>",
      ]) {
        document.body.innerHTML = html
        expect(isOverlayOpen()).toBe(false)
      }
      expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(true)

      for (const html of [
        "<div role=\"dialog\"></div>", "<div role=\"alertdialog\"></div>", "<div data-slot=\"sheet-content\"></div>",
        "<div data-vaul-drawer=\"\"></div>", "<div data-slot=\"popover-content\"></div>", "<div role=\"menu\"></div>",
        "<div data-slot=\"select-content\"></div>", "<div role=\"listbox\"></div>", "<div data-command-palette=\"\"></div>",
      ]) {
        document.body.innerHTML = html
        expect(isOverlayOpen()).toBe(true)
      }
      expect(dispatchKey(document.body, { key: "g", code: "KeyG" }).defaultPrevented).toBe(false)
    } finally {
      detach()
      unregister()
    }
  })

  it("classifies inputs, contenteditable, checkboxes, and comboboxes", () => {
    const editable = document.createElement("div")
    editable.setAttribute("contenteditable", "true")
    const child = document.createElement("span")
    editable.appendChild(child)
    const checkbox = document.createElement("input")
    checkbox.type = "checkbox"
    const selectTrigger = document.createElement("button")
    selectTrigger.setAttribute("role", "combobox")

    expect(readFocusContext(document.createElement("textarea"))).toEqual({ inField: true, controls: [], inDetailsPanel: false })
    expect(readFocusContext(document.createElement("select"))).toEqual({ inField: true, controls: [], inDetailsPanel: false })
    expect(readFocusContext(child)).toEqual({ inField: true, controls: [], inDetailsPanel: false })
    expect(readFocusContext(checkbox)).toEqual({ inField: false, controls: ["checkbox"], inDetailsPanel: false })
    expect(readFocusContext(selectTrigger)).toEqual({ inField: false, controls: ["button", "combobox"], inDetailsPanel: false })
  })

  it("marks focus inside the details panel", () => {
    const panel = document.createElement("div")
    panel.setAttribute("data-torrent-details-panel", "")
    const tab = document.createElement("button")
    panel.appendChild(tab)
    document.body.appendChild(panel)

    expect(readFocusContext(tab)).toEqual({ inField: false, controls: ["button"], inDetailsPanel: true })
    expect(readFocusContext(document.createElement("button")).inDetailsPanel).toBe(false)
  })
})
