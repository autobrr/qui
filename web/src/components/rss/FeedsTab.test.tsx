/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import type { RSSItems } from "@/types"
import { FeedsTab } from "./FeedsTab"

const mocks = vi.hoisted(() => ({
  saves: new Array<{ reject: (error: Error) => void }>(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  const held = () => new Promise<void>((_resolve, reject) => mocks.saves.push({ reject }))
  return { ...actual, api: { ...actual.api, moveRSSItem: held } }
})

vi.mock("@/hooks/useInstanceCapabilities", () => ({
  useInstanceCapabilities: () => ({ data: undefined }),
}))

vi.mock("@/components/torrents/AddTorrentDialog", () => ({
  AddTorrentDialog: () => null,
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

const nameField = () => screen.getByRole<HTMLInputElement>("textbox", { name: "renameDialog.title" })

async function openRename(feed: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: "common:kit.moreActions", description: feed }), { button: 0, ctrlKey: false })
  fireEvent.click(await screen.findByRole("menuitem", { name: "feeds.rename" }))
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
