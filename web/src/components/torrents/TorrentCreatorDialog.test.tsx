/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { stubPhone } from "@/test/stubPhone"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { activeTrackers, activeTrackerURLs, capabilities, createTorrent, createWrapper, getInstances } from "./__tests__/torrent-creator-test-fixture"
import { TorrentCreatorDialog } from "./TorrentCreatorDialog"

describe("TorrentCreatorDialog", () => {
  it("focuses sourcePath on desktop open", async () => {
    stubPhone("desktop")
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    await waitFor(() => expect(document.activeElement?.id).toBe("sourcePath"))
  })

  it("stays open on Cancel and Escape while creating", async () => {
    stubPhone("desktop")
    createTorrent.mockReturnValue(new Promise(() => {}))
    const onOpenChange = vi.fn()
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={onOpenChange} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/show" } })
    fireEvent.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({
      sourceHost: "qui", format: "v1", pieceSize: undefined, trackerTargets: undefined,
    })))

    const dialog = screen.getByRole("dialog")
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it.each([
    ["the qBittorrent host of a suggestion", false, "qbittorrent"],
    ["the qui host after the user picks it", false, "qui"],
    ["no host when both share the files", true, undefined],
  ])("sends %s", async (_name, hasLocalFilesystemAccess, sourceHost) => {
    stubPhone("desktop")
    Object.assign(capabilities, { supportsPathAutocomplete: true, supportsTorrentCreation: true })
    getInstances.mockResolvedValue([{ id: 1, hasLocalFilesystemAccess }])
    const user = userEvent.setup()
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    await user.click(screen.getByRole("button", { name: "/remote/release" }))
    if (hasLocalFilesystemAccess) await waitFor(() => expect(screen.queryByRole("combobox", { name: "Files are on" })).toBeNull())
    if (sourceHost === "qui") {
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Files are on" }), { key: "Enter" })
      fireEvent.click(await screen.findByRole("option", { name: "qui host" }))
      expect(screen.queryByRole("button", { name: "/remote/release" })).toBeNull()
    }
    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({ sourcePath: "/remote/release", sourceHost })))
  })

  it.each([
    ["the version is unknown", "", "", "qbittorrent"],
    ["the lookup then finds no creator", "", "2.10.4", "qbittorrent"],
    ["the version becomes unknown", "2.10.4", "", "qui"],
  ])("keeps the host of the typed path when %s", async (_name, before, after, sourceHost) => {
    stubPhone("desktop")
    capabilities.webAPIVersion = before
    const { rerender } = render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/show" } })
    capabilities.webAPIVersion = after
    rerender(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />)
    expect(screen.getByRole("combobox", { name: "Files are on" }).textContent).toBe(sourceHost === "qui" ? "qui host" : "qBittorrent host")
    fireEvent.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({ sourceHost })))
  })

  it("discovers URLs for an ambiguous tracker, shows progress, masks choices, and allows switching", async () => {
    stubPhone("desktop")
    const user = userEvent.setup()
    const firstURL = "https://active.example/key-alpha/announce"
    const secondURL = "https://active.example/key-beta/announce"
    let finishDiscovery: (urls: Record<string, string[]>) => void = () => {}
    activeTrackers.mockResolvedValue({ "active.example": "" })
    activeTrackerURLs.mockImplementation(() => new Promise((resolve) => { finishDiscovery = resolve }))
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/sample" } })
    const picker = screen.getByRole("combobox", { name: "Add tracker from your active torrents" })
    await waitFor(() => expect(picker).toHaveProperty("disabled", false))
    fireEvent.keyDown(picker, { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "active.example" }))

    expect(activeTrackerURLs).toHaveBeenCalledWith(1)
    expect(screen.getByRole("status").textContent).toContain("Loading tracker URLs")
    expect(screen.getByRole("button", { name: "Create Torrent" })).toHaveProperty("disabled", true)

    await act(async () => {
      finishDiscovery({ "active.example": [firstURL, secondURL] })
    })

    const input = screen.getByLabelText("Tracker 1 announce URL · active.example")
    expect(input).toHaveProperty("type", "password")
    expect(input).toHaveProperty("value", firstURL)
    expect(screen.getByRole("button", { name: "Create Torrent" })).toHaveProperty("disabled", false)

    const altSelect = screen.getByRole("combobox", { name: "Tracker 1 detected announce URLs" })
    expect(altSelect.textContent).toContain("https://active.example/•••• (#1)")
    expect(altSelect.textContent).not.toContain("key-alpha")

    await user.click(screen.getByRole("button", { name: "Show tracker 1 URL" }))
    expect(input).toHaveProperty("type", "text")
    expect(altSelect.textContent).toBe(firstURL)

    fireEvent.keyDown(altSelect, { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: secondURL }))
    expect(input).toHaveProperty("value", secondURL)

    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({
      trackerTargets: [{ announceURL: secondURL, source: undefined }],
    })))
  })

  it.each([
    { lookup: "pending", next: "another instance", nextId: 2 },
    { lookup: "completed", next: "another instance", nextId: 2 },
    { lookup: "pending", next: "the reopened instance", nextId: 1 },
  ])("isolates a $lookup tracker lookup from $next", async ({ lookup, nextId }) => {
    stubPhone("desktop")
    const urls = { "active.example": ["https://active.example/instance-a/announce", "https://active.example/alternate-a/announce"] }
    const nextURL = "https://active.example/instance-b/announce"
    let finishLookup = () => {}
    activeTrackers.mockResolvedValueOnce({ "active.example": "" }).mockResolvedValue({ "active.example": nextURL })
    activeTrackerURLs.mockReturnValue(new Promise((resolve) => { finishLookup = () => resolve(urls) }))
    const onOpenChange = vi.fn()
    const { rerender } = render(<TorrentCreatorDialog instanceId={1} open onOpenChange={onOpenChange} />, { wrapper: createWrapper() })

    async function pickTracker() {
      const picker = screen.getByRole("combobox", { name: "Add tracker from your active torrents" })
      await waitFor(() => expect(picker).toHaveProperty("disabled", false))
      fireEvent.keyDown(picker, { key: "Enter" })
      fireEvent.click(await screen.findByRole("option", { name: "active.example" }))
    }

    await pickTracker()
    expect(screen.getByRole("status").textContent).toContain("Loading tracker URLs")
    if (lookup === "completed") {
      await act(async () => { finishLookup() })
      expect(screen.getByRole("combobox", { name: "Tracker 1 detected announce URLs" })).toBeTruthy()
    }

    if (nextId === 1) rerender(<TorrentCreatorDialog instanceId={1} open={false} onOpenChange={onOpenChange} />)
    rerender(<TorrentCreatorDialog instanceId={nextId} open onOpenChange={onOpenChange} />)
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.queryByLabelText(/Tracker 1 announce URL/)).toBeNull()

    await waitFor(() => expect(screen.getByRole("combobox", { name: "Add tracker from your active torrents" })).toHaveProperty("disabled", false))
    if (lookup === "pending") await act(async () => { finishLookup() })
    await pickTracker()
    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/sample" } })
    fireEvent.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(nextId, expect.objectContaining({
      trackerTargets: [{ announceURL: nextURL, source: undefined }],
    })))
  })

  it("masks ambiguous tracker URLs in incognito mode while submitting the selected URL", async () => {
    stubPhone("desktop")
    localStorage.setItem("qui-incognito-mode", "true")
    const user = userEvent.setup()
    const firstURL = "https://secret-site.example/alpha-token/announce"
    const secondURL = "https://secret-site.example/beta-token/announce"
    activeTrackers.mockResolvedValue({ "secret-site.example": "" })
    activeTrackerURLs.mockResolvedValue({ "secret-site.example": [firstURL, secondURL] })
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/sample" } })
    const picker = screen.getByRole("combobox", { name: "Add tracker from your active torrents" })
    await waitFor(() => expect(picker).toHaveProperty("disabled", false))
    fireEvent.keyDown(picker, { key: "Enter" })
    const option = await screen.findByRole("option")
    expect(option.textContent).not.toContain("secret-site.example")
    fireEvent.click(option)

    const altSelect = await screen.findByRole("combobox", { name: "Tracker 1 detected announce URLs" })
    expect(altSelect.textContent).not.toMatch(/secret-site\.example|alpha-token|beta-token/)

    await user.click(screen.getByRole("button", { name: "Show tracker 1 URL" }))
    const input = screen.getByLabelText(/Tracker 1 announce URL/)
    expect(input).toHaveProperty("readOnly", true)
    expect((input as HTMLInputElement).value).not.toMatch(/secret-site\.example|alpha-token/)

    fireEvent.keyDown(altSelect, { key: "Enter" })
    const options = await screen.findAllByRole("option")
    expect(options).toHaveLength(2)
    expect(options[1].textContent).not.toMatch(/secret-site\.example|beta-token/)
    fireEvent.click(options[1])

    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({
      trackerTargets: [{ announceURL: secondURL, source: undefined }],
    })))
  })

  it("handles lookup errors with retry and never overwrites manual edits during discovery", async () => {
    stubPhone("desktop")
    const user = userEvent.setup()
    const discoveredURL = "https://active.example/discovered/announce"
    const manualURL = "https://active.example/manual/announce"
    let finishRetry: (urls: Record<string, string[]>) => void = () => {}
    activeTrackers.mockResolvedValue({ "active.example": "" })
    activeTrackerURLs
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = resolve }))
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    const picker = screen.getByRole("combobox", { name: "Add tracker from your active torrents" })
    await waitFor(() => expect(picker).toHaveProperty("disabled", false))
    fireEvent.keyDown(picker, { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "active.example" }))

    expect(await screen.findByRole("alert")).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(screen.getByRole("status").textContent).toContain("Loading tracker URLs")

    const input = screen.getByLabelText("Tracker 1 announce URL · active.example")
    fireEvent.change(input, { target: { value: manualURL } })
    expect(screen.queryByRole("status")).toBeNull()

    await act(async () => {
      finishRetry({ "active.example": [discoveredURL] })
    })
    expect(input).toHaveProperty("value", manualURL)
  })

  it("applies per-site overrides with separate output", async () => {
    stubPhone("desktop")
    const user = userEvent.setup()
    render(<TorrentCreatorDialog instanceId={1} open onOpenChange={vi.fn()} />, { wrapper: createWrapper() })

    fireEvent.change(screen.getByLabelText(/Source Path/i), { target: { value: "/data/sample" } })
    await user.click(screen.getByRole("button", { name: "Add custom tracker" }))
    fireEvent.paste(screen.getByLabelText(/Tracker 1 announce URL/), {
      clipboardData: { getData: () => "https://one.example/announce\nhttps://two.example/announce" },
    })
    await user.click(screen.getByRole("checkbox", { name: "Override source for tracker 1" }))
    fireEvent.change(screen.getByLabelText("Tracker 1 source"), { target: { value: "ONE" } })
    await user.click(screen.getByRole("checkbox", { name: "Override source for tracker 2" }))
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Tracker output" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("option", { name: "Separate torrents" }))

    await user.click(screen.getByRole("switch", { name: "Add to qBittorrent" }))
    await user.click(screen.getByRole("switch", { name: "Force new hashing" }))
    await user.click(screen.getByRole("button", { name: "Advanced Options" }))
    fireEvent.change(screen.getByLabelText("Exclude file patterns"), { target: { value: "*.txt\n *.jpg " } })
    fireEvent.change(screen.getByLabelText("Torrent name override"), { target: { value: "Sample name" } })
    await user.click(screen.getByRole("switch", { name: "Omit creation date" }))

    await user.click(screen.getByRole("button", { name: "Create Torrent" }))
    await waitFor(() => expect(createTorrent).toHaveBeenCalledWith(1, expect.objectContaining({
      trackerTargets: [
        { announceURL: "https://one.example/announce", source: "ONE" },
        { announceURL: "https://two.example/announce", source: "" },
      ],
      trackerMode: "individual", startSeeding: false, forceNewHash: true,
      excludePatterns: ["*.txt", "*.jpg"], name: "Sample name", noDate: true,
    })))
  })
})
