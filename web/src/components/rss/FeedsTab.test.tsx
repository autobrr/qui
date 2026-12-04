/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { rssFeedsQuery, rssKeys } from "@/hooks/useRSS"
import type { RSSItems } from "@/types"
import { FeedsTab } from "./FeedsTab"

const mocks = vi.hoisted(() => ({
  saves: new Array<{ reject: (error: Error) => void }>(),
  server: {},
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  const held = () => new Promise<void>((_resolve, reject) => mocks.saves.push({ reject }))
  return { ...actual, api: { ...actual.api, moveRSSItem: held, removeRSSItem: held, getRSSItems: async () => mocks.server } }
})

vi.mock("@/hooks/useInstanceCapabilities", () => ({
  useInstanceCapabilities: () => ({ data: undefined }),
}))

vi.mock("@/components/torrents/AddTorrentDialog", () => ({
  AddTorrentDialog: () => null,
}))

vi.mock("./ArticlesPanel", () => ({
  ArticlesPanel: () => null,
}))

const feeds: RSSItems = {
  "Feed A": { uid: "a", url: "https://example.invalid/a", hasError: false, isLoading: false },
  "Feed B": { uid: "b", url: "https://example.invalid/b", hasError: false, isLoading: false },
}

function renderTab() {
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <FeedsTab
          instanceId={1}
          feedsData={feeds}
          feedsLoading={false}
          feedsIsError={false}
          feedsError={null}
          onRetry={() => {}}
          onAddFeed={() => {}}
          onFeedSelect={() => {}}
        />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

const nested: RSSItems = {
  ...feeds,
  Folder: {
    "Feed C": { uid: "c", url: "https://example.invalid/c", hasError: false, isLoading: false },
    "Feed D": { uid: "d", url: "https://example.invalid/d", hasError: false, isLoading: false },
  },
}

function SelectingTab({ initial }: { initial: string }) {
  const [selected, setSelected] = useState<string | undefined>(initial)
  const { data } = useQuery(rssFeedsQuery(1))
  return (
    <FeedsTab
      instanceId={1}
      feedsData={data}
      feedsLoading={false}
      feedsIsError={false}
      feedsError={null}
      onRetry={() => {}}
      onAddFeed={() => {}}
      selectedFeedPath={selected}
      onFeedSelect={setSelected}
    />
  )
}

function renderSelecting(initial: string) {
  const client = new QueryClient()
  client.setQueryData(rssKeys.feeds(1), nested)
  mocks.server = nested
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SelectingTab initial={initial} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

const selectedFeed = () => screen.queryByRole("button", { current: "page", hidden: true })?.textContent

const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "renameDialog.title" })

async function openRename(feed: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: "common:kit.moreActions", description: feed }), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByRole("menuitem", { name: "feeds.rename" }))
}

async function openMenu(row: string, item: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: "common:kit.moreActions", description: row }), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByRole("menuitem", { name: item }))
}

async function removeAndWait(row: string, item: string, confirm: string) {
  await openMenu(row, item)
  fireEvent.click(await screen.findByRole("button", { name: confirm }))
  await waitFor(() => expect(mocks.saves).toHaveLength(1))
}

async function renameAndWait(feed: string, name: string) {
  await openRename(feed)
  fireEvent.change(nameField(), { target: { value: name } })
  fireEvent.click(screen.getByRole("button", { name: "renameDialog.rename" }))
  await waitFor(() => expect(mocks.saves).toHaveLength(1))
}

beforeEach(() => {
  mocks.saves.length = 0
})

describe("a rename of a feed that qBittorrent refuses", () => {
  it("keeps the rename of another feed that is being typed", async () => {
    const client = renderTab()
    await renameAndWait("Feed A", "Renamed A")
    await openRename("Feed B")
    fireEvent.change(nameField(), { target: { value: "Renamed B" } })

    mocks.saves[0].reject(new Error("qBittorrent refused the name"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(nameField().value).toBe("Renamed B")
  })

  it("opens again with the typed name when no other feed is being edited", async () => {
    const client = renderTab()
    await renameAndWait("Feed A", "Renamed A")
    expect(screen.queryByRole("textbox", { name: "renameDialog.title" })).toBeNull()

    mocks.saves[0].reject(new Error("qBittorrent refused the name"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect((await screen.findByRole<HTMLInputElement>("textbox", { name: "renameDialog.title" })).value).toBe("Renamed A")
  })
})

describe("a rollback of a feed change that qBittorrent refuses", () => {
  it("keeps the feed that the user picked after a remove", async () => {
    const client = renderSelecting("Feed A")
    await removeAndWait("Feed A", "feeds.remove", "removeDialog.confirmFeed")
    fireEvent.click(screen.getByText("Feed B"))

    mocks.saves[0].reject(new Error("qBittorrent refused the remove"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(screen.getByText("Feed A")).toBeTruthy()
    expect(selectedFeed()).toBe("Feed B")
  })

  it("selects the removed feed again when the user picked no other", async () => {
    const client = renderSelecting("Folder\\Feed C")
    await removeAndWait("Folder", "feeds.removeFolder", "removeDialog.confirmFolder")
    expect(selectedFeed()).toBeUndefined()

    mocks.saves[0].reject(new Error("qBittorrent refused the remove"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(selectedFeed()).toBe("Feed C")
  })

  it("keeps the feed that the user picked after a rename", async () => {
    const client = renderSelecting("Feed A")
    await renameAndWait("Feed A", "Renamed A")
    fireEvent.click(screen.getByText("Feed B"))

    mocks.saves[0].reject(new Error("qBittorrent refused the name"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(screen.getByText("Feed A")).toBeTruthy()
    expect(selectedFeed()).toBe("Feed B")
  })

  it("keeps the feed that the user picked inside a renamed folder under its old path", async () => {
    const client = renderSelecting("Folder\\Feed C")
    await renameAndWait("Folder", "Renamed")
    fireEvent.click(screen.getByText("Feed D"))

    mocks.saves[0].reject(new Error("qBittorrent refused the name"))
    await waitFor(() => expect(client.isMutating()).toBe(0))

    expect(screen.getByText("Folder")).toBeTruthy()
    expect(selectedFeed()).toBe("Feed D")
  })
})
