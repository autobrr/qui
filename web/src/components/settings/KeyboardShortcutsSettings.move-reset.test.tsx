/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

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
import { parseShortcut } from "@/lib/shortcuts/shortcut"
import { getEffectiveShortcuts, subscribeEffectiveShortcuts } from "@/lib/shortcuts/store"
import { server } from "@/test/msw/server"

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  queryClient.setQueryData(instancesKey, [])
  return render(
    <QueryClientProvider client={queryClient}>
      <KeyboardShortcutsSettings platform="other" />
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
})

afterEach(() => {
  resetShortcutListenerForTests()
})

describe("KeyboardShortcutsSettings move and reset", () => {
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
      renderPage()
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
    renderPage()
    await user.click(groupTrigger("Navigation"))

    await user.click(screen.getByRole("button", { name: "Change S for Open Statistics" }))
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Record shortcut for Open Statistics" }), { key: "g", code: "KeyG" })
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change S for Open Statistics" })))
    expect(screen.queryByRole("textbox", { name: /^Record shortcut/ })).toBeNull()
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
    renderPage()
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
    renderPage()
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
    renderPage()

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
