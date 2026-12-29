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

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  queryClient.setQueryData(instancesKey, [])
  return render(
    <QueryClientProvider client={queryClient}>
      <KeyboardShortcutsSettings platform="other" />
    </QueryClientProvider>
  )
}

const groupTrigger = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}\\b`) })
const rowNames = (listName: string) =>
  within(screen.getByRole("list", { name: listName }))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("span")?.textContent)

beforeEach(() => {
  localStorage.clear()
  _resetClientSettingsForTests()
  resetShortcutListenerForTests()
})

describe("KeyboardShortcutsSettings torrent actions", () => {
  it("shows 36 torrent actions in six sub-groups, in the order of the right-click menu", async () => {
    seedAndMarkReady({})
    const user = userEvent.setup()
    renderPage()

    const trigger = groupTrigger("Torrent actions")
    expect(within(trigger).getByText("36")).toBeTruthy()
    expect(within(trigger).getByText("Delete")).toBeTruthy()
    expect(within(trigger).getByText("Backspace")).toBeTruthy()
    expect(within(trigger).getByText("F2")).toBeTruthy()
    await user.click(trigger)

    expect(screen.getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent))
      .toEqual(["State", "Queue", "Organize", "Limits and modes", "Cross-Seed", "Copy and share"])
    expect(rowNames("State")).toEqual([
      "Resume", "Pause", "Force Start", "Disable Force Start", "Force Recheck", "Reannounce", "Cancel scheduled delete", "Delete",
    ])
    expect(rowNames("Queue")).toEqual(["Top Priority", "Increase Priority", "Decrease Priority", "Bottom Priority"])
    expect(rowNames("Organize")).toEqual(["Set Tags", "Set Category", "Set Location", "Rename Torrent", "Set Comment"])
    expect(rowNames("Limits and modes")).toEqual([
      "Set Share Limits", "Set Speed Limits", "Enable Sequential Download", "Disable Sequential Download",
      "Enable TMM", "Disable TMM",
    ])
    expect(rowNames("Cross-Seed")).toEqual(["Search Cross-Seeds…", "Add Cross-Seed Manually…", "Filter Cross-Seeds"])
    expect(rowNames("Copy and share")).toEqual([
      "View Details", "Copy Name", "Copy Info Hash v1", "Copy Info Hash v2", "Copy Torrent ID (qBittorrent)", "Copy Full Path", "Copy Magnet Link",
      "Export Torrent", "Transfer to instance", "Share with someone",
    ])
    expect(screen.getByRole("button", { name: "Change Backspace for Delete" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Change F2 for Rename Torrent" })).toBeTruthy()
  })

  it("finds the four queue moves by the name of their sub-group", async () => {
    seedAndMarkReady({})
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByRole("textbox", { name: "Search by command, group, or key" }), "queue")

    expect(within(groupTrigger("Torrent actions")).getByText("4 of 36")).toBeTruthy()
    expect(rowNames("Queue")).toEqual(["Top Priority", "Increase Priority", "Decrease Priority", "Bottom Priority"])
    expect(screen.queryByRole("list", { name: "State" })).toBeNull()
  })

  it("stores a removed Backspace as a removed default, and Reset to default brings it back", async () => {
    seedAndMarkReady({})
    const user = userEvent.setup()
    renderPage()
    await user.click(groupTrigger("Torrent actions"))

    await user.click(screen.getByRole("button", { name: "Remove Backspace" }))
    expect(JSON.parse(localStorage.getItem("qui-shortcut:torrent.delete") ?? "null")).toEqual({ added: [], removed: ["backspace"] })
    expect(screen.queryByRole("button", { name: "Change Backspace for Delete" })).toBeNull()
    expect(screen.getByRole("button", { name: "Change Delete for Delete" })).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Delete is changed from the default" }))
    await user.click(screen.getByRole("menuitem", { name: "Reset to default" }))

    await waitFor(() => expect(localStorage.getItem("qui-shortcut:torrent.delete")).toBe(""))
    expect(screen.getByRole("button", { name: "Change Backspace for Delete" })).toBeTruthy()
  })
})
