/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { KeyboardShortcutsSettings } from "@/components/settings/KeyboardShortcutsSettings"
import { instancesKey } from "@/hooks/useInstances"
import "@/i18n"
import { _resetClientSettingsForTests, seedAndMarkReady } from "@/lib/client-settings"
import {
  attachShortcutListener,
  registerCommandOwner,
  resetShortcutListenerForTests,
  type OwnerHandlers
} from "@/lib/shortcuts/listener"
import type { Platform } from "@/lib/shortcuts/press"
import { parseShortcut } from "@/lib/shortcuts/shortcut"
import { getEffectiveShortcuts, subscribeEffectiveShortcuts } from "@/lib/shortcuts/store"
import { server } from "@/test/msw/server"
import type { InstanceResponse } from "@/types"

const toastWarning = vi.hoisted(() => vi.fn())
const toastDismiss = vi.hoisted(() => vi.fn())

vi.mock("sonner", () => ({
  toast: {
    warning: toastWarning,
    dismiss: toastDismiss,
  },
}))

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

function makeOwnerHandlers(onRun: (id: string) => void): OwnerHandlers<"app-shell"> {
  const handler = (id: string) => ({ canRun: () => true, run: () => onRun(id) })
  return {
    "nav.dashboard": handler("nav.dashboard"),
    "nav.statistics": handler("nav.statistics"),
    "nav.search": handler("nav.search"),
    "nav.cross-seed": handler("nav.cross-seed"),
    "nav.automations": handler("nav.automations"),
    "nav.transfers": handler("nav.transfers"),
    "nav.backups": handler("nav.backups"),
    "nav.rss": handler("nav.rss"),
    "nav.settings": handler("nav.settings"),
    "nav.logs": handler("nav.logs"),
    "instance.1": handler("instance.1"),
    "instance.2": handler("instance.2"),
    "instance.3": handler("instance.3"),
    "instance.4": handler("instance.4"),
    "instance.5": handler("instance.5"),
    "instance.6": handler("instance.6"),
    "instance.7": handler("instance.7"),
    "instance.8": handler("instance.8"),
    "instance.9": handler("instance.9"),
    "instance.unified": handler("instance.unified"),
  }
}

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  resetShortcutListenerForTests()
  toastWarning.mockReset()
  toastDismiss.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  resetShortcutListenerForTests()
})

describe("KeyboardShortcutsSettings", () => {
  it("disables all inputs until Client settings are settled", async () => {
    localStorage.setItem("qui-shortcut:nav.dashboard", JSON.stringify({ added: ["g"], removed: [] }))
    const user = userEvent.setup()
    renderPage()
    await user.click(groupTrigger("Navigation"))

    expect(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Change G for Open Dashboard" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Remove G" }).hasAttribute("disabled")).toBe(true)
  })

  it("records, replaces, and removes one of two keys with keyboard focus and status announcements", async () => {
    settle()
    const user = userEvent.setup()
    renderPage("other")
    await user.click(groupTrigger("Navigation"))

    await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))

    const input = screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute("inputmode")).toBe("none")
    expect(
      screen.getByText("Keys that the browser or the system keeps, such as Ctrl+T, do not arrive here.")
    ).toBeTruthy()
    expect(screen.getByRole("status").textContent).toContain("Recording shortcut for Open Dashboard")

    fireEvent.keyDown(input, { key: "Control", code: "ControlLeft", ctrlKey: true })
    expect(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })).toBeTruthy()

    fireEvent.keyDown(input, { key: "g", code: "KeyG" })

    const gKey = screen.getByRole("button", { name: "Change G for Open Dashboard" })
    expect(document.activeElement).toBe(gKey)
    expect(screen.getByRole("status").textContent).toBe("Recorded G for Open Dashboard.")
    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe(
      JSON.stringify({ added: ["g"], removed: [] })
    )

    const addAgain = screen.getByRole("button", { name: "Add shortcut for Open Dashboard" })
    addAgain.focus()
    await user.keyboard("{Enter}")
    const secondInput = screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })
    fireEvent.keyDown(secondInput, { key: "Enter", code: "Enter", repeat: true })
    expect(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })).toBeTruthy()
    fireEvent.keyDown(secondInput, { key: "h", code: "KeyH" })

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change H for Open Dashboard" }))

    await user.click(screen.getByRole("button", { name: "Change G for Open Dashboard" }))
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), {
      key: "d",
      code: "KeyD",
    })

    expect(screen.queryByRole("button", { name: "Change G for Open Dashboard" })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change D for Open Dashboard" }))

    await user.tab()
    const removeD = screen.getByRole("button", { name: "Remove D" })
    expect(document.activeElement).toBe(removeD)

    await user.click(removeD)
    expect(screen.queryByRole("button", { name: "Change D for Open Dashboard" })).toBeNull()
    expect(screen.getByRole("button", { name: "Change H for Open Dashboard" })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
    expect(screen.getByRole("status").textContent).toBe("Removed D from Open Dashboard.")
  })

  it("starts recording with Space without recording Space and stores Cmd+E as mod+e across platforms", async () => {
    settle()
    const user = userEvent.setup()
    const { unmount } = renderPage("mac")
    await user.click(groupTrigger("Navigation"))

    const addDashboard = screen.getByRole("button", { name: "Add shortcut for Open Dashboard" })
    addDashboard.focus()
    await user.keyboard(" ")

    const input = screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })
    expect(document.activeElement).toBe(input)
    expect(screen.getByText("Keys that the browser or the system keeps, such as ⌘T, do not arrive here.")).toBeTruthy()

    fireEvent.keyDown(input, { key: "e", code: "KeyE", metaKey: true })
    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe(
      JSON.stringify({ added: ["mod+e"], removed: [] })
    )
    expect(screen.getByRole("button", { name: "Change ⌘E for Open Dashboard" })).toBeTruthy()

    unmount()
    renderPage("other")
    await user.click(groupTrigger("Navigation"))
    expect(screen.getByRole("button", { name: "Change Ctrl+E for Open Dashboard" })).toBeTruthy()
  })

  it("shows both ctrl+g and mod+g on one Command on macOS and ignores pressing an already-held key", async () => {
    settle({
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["ctrl+g"], removed: [] }),
    })
    const user = userEvent.setup()
    renderPage("mac")
    await user.click(groupTrigger("Navigation"))

    await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), {
      key: "g",
      code: "KeyG",
      metaKey: true,
    })

    expect(screen.getByRole("button", { name: "Change ⌃G for Open Dashboard" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Change ⌘G for Open Dashboard" })).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), {
      key: "g",
      code: "KeyG",
      metaKey: true,
    })
    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe(
      JSON.stringify({ added: ["ctrl+g", "mod+g"], removed: [] })
    )
  })

  it("cancels on Escape, Cancel button, Tab, blur, and starting another recording, while silencing the listener", async () => {
    settle({
      "qui-shortcut:nav.statistics": JSON.stringify({ added: ["s"], removed: [] }),
    })
    const ran: string[] = []
    const unregister = registerCommandOwner("app-shell", makeOwnerHandlers((id) => ran.push(id)))
    const detach = attachShortcutListener({ getPlatform: () => "other" })

    try {
      const user = userEvent.setup()
      renderPage("other")
      await user.click(groupTrigger("Navigation"))

      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      const input = screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })
      fireEvent.keyDown(input, { key: "s", code: "KeyS" })
      expect(ran).toEqual([])
      await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }))

      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), { key: "Escape", code: "Escape" })
      expect(screen.queryByRole("textbox")).toBeNull()
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      expect(screen.getByRole("status").textContent).toBe("Recording cancelled.")

      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      await user.click(screen.getByRole("button", { name: "Cancel" }))
      expect(screen.queryByRole("textbox")).toBeNull()
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))

      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      await user.tab()
      expect(screen.queryByRole("textbox")).toBeNull()
      expect(document.activeElement).not.toBe(document.body)

      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Search" }))
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Record shortcut for Open Search" }))
      expect(screen.queryByRole("textbox", { name: "Record shortcut for Open Dashboard" })).toBeNull()

      fireEvent.blur(screen.getByRole("textbox", { name: "Record shortcut for Open Search" }))
      expect(screen.queryByRole("textbox")).toBeNull()

      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
      await user.click(screen.getByRole("button", { name: "Remove S" }))
      expect(screen.queryByRole("textbox")).toBeNull()
      expect(screen.getByRole("status").textContent).toBe("Removed S from Open Statistics.")
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add shortcut for Open Statistics" }))
    } finally {
      detach()
      unregister()
    }
  })

  it("rejects fixed keys, IME compositions, dead keys, and AltGr with a clear reason", async () => {
    settle({
      "qui-shortcut:instance.1": JSON.stringify({ added: ["g"], removed: [] }),
    })
    const user = userEvent.setup()
    renderPage("other", [makeInstance(1, "Seedbox")])
    await user.click(groupTrigger("Navigation"))

    await user.click(screen.getByRole("button", { name: "Add shortcut for Open Statistics" }))
    const input = screen.getByRole("textbox", { name: "Record shortcut for Open Statistics" })
    const row = input.closest("li")
    expect(row).not.toBeNull()
    if (!row) return

    fireEvent.keyDown(input, { key: "ArrowDown", code: "ArrowDown" })
    expect(within(row).getByText("Arrow Down is a fixed key: Move one row")).toBeTruthy()

    const windowEvents: string[] = []
    const onWindowKeyDown = (event: KeyboardEvent) => {
      windowEvents.push(event.key)
    }
    window.addEventListener("keydown", onWindowKeyDown)
    try {
      fireEvent.keyDown(input, { key: "k", code: "KeyK", ctrlKey: true })
    } finally {
      window.removeEventListener("keydown", onWindowKeyDown)
    }
    expect(windowEvents).toEqual([])
    expect(within(row).getByText("Ctrl+K is a fixed key: Open the palette")).toBeTruthy()
    expect(screen.getByRole("textbox", { name: "Record shortcut for Open Statistics" })).toBeTruthy()

    fireEvent.keyDown(input, { key: "Process", code: "KeyA", keyCode: 229 })
    expect(within(row).getByText("Turn the input method off to record a key")).toBeTruthy()

    fireEvent.keyDown(input, { key: "Dead", code: "BracketLeft" })
    expect(
      within(row).getByText("Dead keys combine with the next key, so they cannot be part of a Shortcut")
    ).toBeTruthy()

    const altGrEvent = new KeyboardEvent("keydown", { key: "@", code: "KeyQ", bubbles: true, cancelable: true })
    Object.defineProperty(altGrEvent, "getModifierState", {
      value: (mod: string) => mod === "AltGraph",
    })
    fireEvent(input, altGrEvent)
    expect(
      within(row).getByText("AltGr types characters, so it cannot be part of a Shortcut")
    ).toBeTruthy()

    expect(localStorage.getItem("qui-shortcut:nav.statistics")).toBeNull()
  })

  it("shows inactive clashing shortcuts with the winning Command name and removes them with ×", async () => {
    settle({
      "qui-shortcut:nav.automations": JSON.stringify({ added: ["g"], removed: [] }),
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }),
    })
    const user = userEvent.setup()
    renderPage("other")
    await user.click(groupTrigger("Navigation"))

    expect(screen.getByText("Not active — Open Automations uses G")).toBeTruthy()

    const navList = screen.getByRole("list", { name: "Navigation" })
    const dashboardItem = within(navList).getByText("Open Dashboard").closest("li")
    expect(dashboardItem).not.toBeNull()
    if (!dashboardItem) return

    await user.click(within(dashboardItem).getByRole("button", { name: "Remove G" }))
    expect(screen.queryByText("Not active — Open Automations uses G")).toBeNull()
    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe("")
  })

  it("keeps a recorded shortcut in this browser and shows the sync warning after a failed save", async () => {
    vi.useFakeTimers()
    server.use(
      http.put("*/api/client-settings", () => HttpResponse.json({ error: "offline" }, { status: 500 }))
    )

    settle()
    renderPage("other")
    fireEvent.click(groupTrigger("Navigation"))

    fireEvent.click(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
    const input = screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })
    fireEvent.keyDown(input, { key: "g", code: "KeyG" })

    expect(screen.getByRole("button", { name: "Change G for Open Dashboard" })).toBeTruthy()

    await vi.advanceTimersByTimeAsync(900)
    await vi.advanceTimersByTimeAsync(2100)

    expect(screen.getByRole("button", { name: "Change G for Open Dashboard" })).toBeTruthy()
    expect(toastWarning).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe(
      JSON.stringify({ added: ["g"], removed: [] })
    )
  })

  function rowOf(name: string): HTMLElement {
    const row = within(screen.getByRole("list", { name: "Navigation" })).getByText(name).closest("li")
    if (!row) throw new Error(`no row for ${name}`)
    return row
  }

  function recordedPuts(): Record<string, string>[] {
    const bodies: Record<string, string>[] = []
    server.use(http.put("*/api/client-settings", async ({ request }) => {
      bodies.push(await request.json() as Record<string, string>)
      return HttpResponse.json({})
    }))
    return bodies
  }

  it("asks Move it here? for a taken key, and yes takes it from an active and an inactive holder in one request", async () => {
    settle({
      "qui-shortcut:nav.automations": JSON.stringify({ added: ["g"], removed: [] }),
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }),
    })
    const bodies = recordedPuts()
    const ran: string[] = []
    const unregister = registerCommandOwner("app-shell", makeOwnerHandlers((id) => ran.push(id)))
    const detach = attachShortcutListener({ getPlatform: () => "other" })
    const gPress = parseShortcut("g")
    const seen: (string | undefined)[] = []
    const unsubscribe = subscribeEffectiveShortcuts(() => {
      if (gPress) seen.push(getEffectiveShortcuts().lookup(gPress, "other")?.id)
    })

    try {
      const user = userEvent.setup()
      renderPage("other")
      await user.click(groupTrigger("Navigation"))
      await user.click(screen.getByRole("button", { name: "Add shortcut for Open Statistics" }))
      fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Statistics" }), { key: "g", code: "KeyG" })

      const dialog = screen.getByRole("alertdialog", { name: "Move it here?" })
      expect(within(dialog).getByText("G runs Open Automations. Move it to Open Statistics?")).toBeTruthy()
      expect(screen.getByRole("textbox", { name: "Record shortcut for Open Statistics", hidden: true })).toBeTruthy()

      await user.click(within(dialog).getByRole("button", { name: "Move it here" }))

      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change G for Open Statistics" })))
      expect(within(rowOf("Open Automations")).queryByRole("button", { name: /^Change G/ })).toBeNull()
      expect(within(rowOf("Open Dashboard")).queryByRole("button", { name: /^Change G/ })).toBeNull()
      expect(screen.getByRole("status").textContent).toBe("Moved G to Open Statistics.")
      expect(seen).toEqual(["nav.statistics"])

      fireEvent.keyDown(document.body, { key: "g", code: "KeyG" })
      expect(ran).toEqual(["nav.statistics"])

      await waitFor(() => expect(bodies).toHaveLength(1), { timeout: 2_000 })
      expect(bodies[0]).toEqual({
        "qui-shortcut:nav.automations": "",
        "qui-shortcut:nav.dashboard": "",
        "qui-shortcut:nav.statistics": JSON.stringify({ added: ["g"], removed: [] }),
      })
    } finally {
      unsubscribe()
      detach()
      unregister()
    }
  })

  it("leaves both rows as they were on no, and puts focus back where the recording started", async () => {
    settle({
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }),
      "qui-shortcut:nav.statistics": JSON.stringify({ added: ["s"], removed: [] }),
    })
    const user = userEvent.setup()
    renderPage("other")
    await user.click(groupTrigger("Navigation"))

    await user.click(screen.getByRole("button", { name: "Change S for Open Statistics" }))
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Statistics" }), { key: "g", code: "KeyG" })
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change S for Open Statistics" })))
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.getByRole("button", { name: "Change G for Open Dashboard" })).toBeTruthy()
    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe(JSON.stringify({ added: ["g"], removed: [] }))
    expect(localStorage.getItem("qui-shortcut:nav.statistics")).toBe(JSON.stringify({ added: ["s"], removed: [] }))
  })

  it("moves a key that is not active to its row through Move it here, and a click on the key records", async () => {
    settle({
      "qui-shortcut:nav.automations": JSON.stringify({ added: ["g"], removed: [] }),
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }),
    })
    const user = userEvent.setup()
    renderPage("other")
    await user.click(groupTrigger("Navigation"))

    await user.click(screen.getByRole("button", { name: "Change G for Open Dashboard" }))
    expect(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Dashboard" }), { key: "Escape", code: "Escape" })

    const dashboard = rowOf("Open Dashboard")
    expect(within(dashboard).getByText(/Not active — Open Automations uses G/)).toBeTruthy()
    await user.click(within(dashboard).getByRole("button", { name: "Move it here" }))
    const dialog = screen.getByRole("alertdialog", { name: "Move it here?" })
    expect(within(dialog).getByText("G runs Open Automations. Move it to Open Dashboard?")).toBeTruthy()
    await user.click(within(dialog).getByRole("button", { name: "Move it here" }))

    expect(screen.queryByText(/Not active/)).toBeNull()
    expect(getEffectiveShortcuts().lookup(parseShortcut("g")!, "other")?.id).toBe("nav.dashboard")
    expect(localStorage.getItem("qui-shortcut:nav.automations")).toBe("")
  })

  it("marks a changed row with a dot whose menu resets it to the default", async () => {
    settle({ "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }) })
    const user = userEvent.setup()
    renderPage("other")
    await user.click(groupTrigger("Navigation"))

    expect(screen.queryByRole("button", { name: "Open Statistics is changed from the default" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Open Dashboard is changed from the default" }))
    await user.click(screen.getByRole("menuitem", { name: "Reset to default" }))

    await waitFor(() => expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe(""))
    expect(screen.queryByRole("button", { name: "Open Dashboard is changed from the default" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Change G for Open Dashboard" })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add shortcut for Open Dashboard" }))
    expect(screen.getByRole("status").textContent).toBe("Reset Open Dashboard to its default keys.")
  })

  it("asks before Reset all, then resets every changed Command in one request", async () => {
    settle({
      "qui-shortcut:nav.dashboard": JSON.stringify({ added: ["g"], removed: [] }),
      "qui-shortcut:instance.4": JSON.stringify({ added: ["mod+4"], removed: [] }),
    })
    const bodies = recordedPuts()
    const user = userEvent.setup()
    renderPage("other")

    await user.click(screen.getByRole("button", { name: "Reset all" }))
    const dialog = screen.getByRole("alertdialog", { name: "Reset all shortcuts?" })
    expect(within(dialog).getByText("2 changed commands go back to their default keys.")).toBeTruthy()
    await user.click(within(dialog).getByRole("button", { name: "Reset all" }))

    expect(localStorage.getItem("qui-shortcut:nav.dashboard")).toBe("")
    expect(localStorage.getItem("qui-shortcut:instance.4")).toBe("")
    expect(screen.getByRole("button", { name: "Reset all" }).hasAttribute("disabled")).toBe(true)
    await waitFor(() => expect(document.activeElement).toBe(groupTrigger("Navigation")))
    await waitFor(() => expect(bodies).toHaveLength(1), { timeout: 2_000 })
    expect(bodies[0]).toEqual({ "qui-shortcut:nav.dashboard": "", "qui-shortcut:instance.4": "" })
  })
})
