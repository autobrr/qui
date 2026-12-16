/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { readRaw } from "@/lib/client-settings"
import { stubPhone } from "@/test/stubPhone"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { activeTrackers, activeTrackerURLs, createTorrent, createWrapper } from "./__tests__/torrent-creator-test-fixture"
import { TorrentCreatorDialog } from "./TorrentCreatorDialog"
import { CREATOR_PRESETS_KEY } from "./torrent-creator-fields"

describe("Torrent creator presets", () => {
  it("masks restored values in incognito and submits the saved values", async () => {
    stubPhone("desktop")
    const user = userEvent.setup()
    const settings = { comment: "Private preset comment", name: "Private torrent name", torrentFilePath: "/private/output.torrent" }
    localStorage.setItem("qui-incognito-mode", "true")
    localStorage.setItem(CREATOR_PRESETS_KEY, JSON.stringify([{ name: "Saved preset", settings, trackers: [] }]))
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/release" } })
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Apply a preset" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Saved preset" }))
    await user.click(screen.getByRole("button", { name: "Advanced Options" }))

    for (const [label, stored] of [["Comment", settings.comment], ["Torrent name override", settings.name], ["Save .torrent to (optional)", settings.torrentFilePath]]) {
      const input = screen.getByLabelText(label, { exact: true })
      expect(input).toHaveProperty("value", "")
      expect(input.getAttribute("placeholder")).toBeTruthy()
      expect(input.getAttribute("placeholder")).not.toBe(stored)
    }
    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining(settings)))
  })

  it("saves and applies global presets without storing content paths or announce credentials", async () => {
    stubPhone("desktop")
    const user = userEvent.setup()
    const testURL = "https://active.example/synthetic-passkey/announce"
    activeTrackers.mockResolvedValue({ "active.example": testURL })
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    const path = screen.getByLabelText(/Source Path/i)
    fireEvent.change(path, { target: { value: "/data/first" } })
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Add tracker from your active torrents" })).toHaveProperty("disabled", false))
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Add tracker from your active torrents" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "active.example" }))
    await user.click(screen.getByRole("button", { name: "Add custom tracker" }))
    fireEvent.change(screen.getByLabelText(/Tracker 2 announce URL/), { target: { value: "https://other.example/private-token/announce" } })
    await user.click(screen.getByRole("switch", { name: "Private torrent" }))
    fireEvent.change(screen.getByLabelText("Preset name"), { target: { value: "Sample preset" } })
    await user.click(screen.getByRole("button", { name: "Save as preset" }))
    expect(readRaw(CREATOR_PRESETS_KEY)).toContain("active.example")
    expect(readRaw(CREATOR_PRESETS_KEY)).not.toMatch(/first|synthetic-passkey|private-token/)

    const newURL = "https://active.example/rotated-passkey/announce"
    let finishLookup: (urls: Record<string, string[]>) => void = () => {}
    activeTrackerURLs.mockImplementation(() => new Promise((resolve) => { finishLookup = resolve }))
    fireEvent.change(path, { target: { value: "/data/second" } })
    await user.click(screen.getByRole("button", { name: "Remove tracker 1" }))
    await user.click(screen.getByRole("switch", { name: "Private torrent" }))
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Apply a preset" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Sample preset" }))
    expect(path).toHaveProperty("value", "/data/second")
    expect(screen.getByLabelText(/Tracker 1 announce URL/)).toHaveProperty("value", "")
    expect(screen.getByRole("status").textContent).toContain("Loading tracker URLs")
    await act(async () => {
      finishLookup({ "active.example": [newURL] })
    })
    await waitFor(() => expect(screen.getByLabelText(/Tracker 1 announce URL/)).toHaveProperty("value", newURL))
    expect(screen.getByLabelText(/Tracker 2 announce URL/)).toHaveProperty("value", "")
    expect(screen.getByRole("switch", { name: "Private torrent" }).getAttribute("aria-checked")).toBe("false")

    const altA = "https://active.example/key-a/announce"
    const altB = "https://active.example/key-b/announce"
    activeTrackerURLs.mockResolvedValue({ "active.example": [altA, altB] })
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Apply a preset" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Sample preset" }))
    await waitFor(() => expect(screen.getByLabelText(/Tracker 1 announce URL/)).toHaveProperty("value", altA))
    const altSelect = screen.getByRole("combobox", { name: "Tracker 1 detected announce URLs" })
    fireEvent.keyDown(altSelect, { key: "Enter" })
    fireEvent.click((await screen.findAllByRole("option"))[1])
    expect(screen.getByLabelText(/Tracker 1 announce URL/)).toHaveProperty("value", altB)

    await user.click(screen.getByRole("button", { name: "Update preset" }))
    expect(readRaw(CREATOR_PRESETS_KEY)).toContain("\"useActive\":true")
    expect(readRaw(CREATOR_PRESETS_KEY)).not.toMatch(/key-a|key-b/)

    activeTrackerURLs.mockRejectedValue(new Error("offline"))
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Apply a preset" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Sample preset" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.getByLabelText(/Tracker 1 announce URL/)).toHaveProperty("value", "")

    await user.click(screen.getByRole("switch", { name: "Private torrent" }))
    await user.click(screen.getByRole("button", { name: "Update preset" }))
    expect(readRaw(CREATOR_PRESETS_KEY)).toContain("\"private\":true")
    await user.click(screen.getByRole("button", { name: "Delete preset" }))
    expect(readRaw(CREATOR_PRESETS_KEY)).toBe("[]")
  })

  it("blocks a preset that combines include and exclude patterns until one is cleared", async () => {
    stubPhone("desktop")
    const user = userEvent.setup()
    localStorage.setItem(CREATOR_PRESETS_KEY, JSON.stringify([{
      name: "Both filters", settings: { includePatterns: "*.mkv", excludePatterns: "sample*" }, trackers: [],
    }]))
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/sample" } })
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Apply a preset" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Both filters" }))
    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    expect(await screen.findAllByText(/include or exclude patterns, not both/)).not.toHaveLength(0)
    expect(createTorrent).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText("Include file patterns"), { target: { value: "" } })
    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({
      includePatterns: [], excludePatterns: ["sample*"],
    })))
  })
})
