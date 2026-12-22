/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { FilesystemCapabilities } from "@/types"
import { api } from "@/lib/api"
import { makeTorrent } from "@/test/mockTorrent"

const mocks = vi.hoisted(() => {
  const empty = { data: undefined, isLoading: false }
  return {
    empty,
    queries: {
      instances: { ...empty, data: [] as unknown[] },
      "torrent-files": { ...empty, data: [{ index: 0, name: "Show.S01/BDMV/index.bdmv", size: 1, progress: 1, priority: 1 }] },
      "torrent-properties": { ...empty, data: { save_path: "/data" } },
    } as Record<string, unknown>,
    capabilities: empty as { data: unknown; isLoading: boolean },
    tab: ["content", () => {}],
    stream: { connected: true, error: null },
    matches: { matchingTorrents: [], isLoadingMatches: false, allInstances: [] },
    discScansEnabled: vi.fn(),
    discScans: { runsByPath: new Map(), runFor: () => undefined, start: { mutate: () => {}, reset: () => {} }, cancel: {} },
    translation: { t: (key: string) => key, i18n: { language: "en" } },
  }
})

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-query")>(),
  useQuery: ({ queryKey }: { queryKey: string[] }) => mocks.queries[queryKey[0]] ?? mocks.empty,
}))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => mocks.translation,
}))
vi.mock("@/hooks/usePersistedTabState", () => ({ usePersistedTabState: () => mocks.tab }))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => mocks.empty }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => mocks.capabilities }))
vi.mock("@/contexts/SyncStreamContext", () => ({ useSyncStream: () => mocks.stream }))
vi.mock("@/lib/cross-seed-utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cross-seed-utils")>(),
  isHardlinkManaged: () => false,
  useLocalCrossSeedMatches: () => mocks.matches,
}))
vi.mock("@/hooks/useDiscScans", () => ({
  useDiscScans: (_instanceId: number, _hash: string, _files: unknown, enabled: boolean) => {
    mocks.discScansEnabled(enabled)
    return mocks.discScans
  },
}))
vi.mock("./TorrentFileTree", () => ({
  TorrentFileSortBar: () => null,
  TorrentFileTree: (props: Record<string, unknown> & { files: unknown[]; onToggleFile: (file: unknown, selected: boolean) => void }) => (
    <div>
      <div data-testid="file-tree">
        {["onDownloadFile", "onShowMediaInfo", "onShowDiscReport"].filter(name => props[name]).join(",")}
      </div>
      <button type="button" onClick={() => props.onToggleFile(props.files[0], false)}>skip the first file</button>
    </div>
  ),
}))

import { TorrentDetailsPanel } from "./TorrentDetailsPanel"

afterEach(() => {
  cleanup()
  mocks.tab[0] = "content"
  delete mocks.queries["torrent-trackers"]
  mocks.capabilities = mocks.empty
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const noCapabilities: FilesystemCapabilities = { read: false, identity: false, trustedIdentity: false, write: false, content: false }
const torrent = makeTorrent({ hash: "abc", name: "Show.S01", state: "uploading", progress: 1 })

const cases = [
  { name: "a local instance", hasLocalFilesystemAccess: true, capabilities: { read: true, identity: true, trustedIdentity: true, write: true, content: true }, canReadContent: true },
  { name: "a remote instance", hasLocalFilesystemAccess: false, capabilities: { ...noCapabilities, read: true }, canReadContent: false },
  { name: "a remote instance with the content capability", hasLocalFilesystemAccess: false, capabilities: { ...noCapabilities, read: true, content: true }, canReadContent: true },
]

describe("TorrentDetailsPanel content actions", () => {
  it.each(cases)("offer download, MediaInfo, and Disc reports from the content capability for $name", async ({ hasLocalFilesystemAccess, capabilities, canReadContent }) => {
    mocks.queries.instances = { ...mocks.empty, data: [{ id: 1, hasLocalFilesystemAccess, capabilities }] }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TorrentDetailsPanel instanceId={1} torrent={torrent} layout="mobile" />
      </QueryClientProvider>
    )

    const tree = await screen.findByTestId("file-tree")
    expect(tree.textContent).toBe(canReadContent ? "onDownloadFile,onShowMediaInfo,onShowDiscReport" : "")
    expect(mocks.discScansEnabled).toHaveBeenLastCalledWith(canReadContent)
  })
})

describe("TorrentDetailsPanel file selection", () => {
  it("deselects every file of a torrent while a file change of another torrent still waits", async () => {
    mocks.capabilities = { ...mocks.empty, data: { supportsFilePriority: true } }
    const setPriority = vi.spyOn(api, "setTorrentFilePriority").mockReturnValue(new Promise(() => {}))
    const client = new QueryClient()
    const panel = (hash: string) => (
      <QueryClientProvider client={client}>
        <TorrentDetailsPanel instanceId={1} torrent={makeTorrent({ hash, name: "Show.S01", state: "uploading", progress: 1 })} layout="mobile" />
      </QueryClientProvider>
    )
    const { rerender } = render(panel("abc"))

    fireEvent.click(await screen.findByRole("button", { name: "skip the first file" }))
    await vi.waitFor(() => expect(setPriority).toHaveBeenLastCalledWith(1, "abc", [0], 0))
    rerender(panel("def"))
    fireEvent.click(await screen.findByRole("button", { name: "detailsPanel.actions.selectNone" }))

    await vi.waitFor(() => expect(setPriority).toHaveBeenLastCalledWith(1, "def", [0], 0))
  })
})

describe("TorrentDetailsPanel tracker removal", () => {
  const hash = "a".repeat(40)
  const url = "https://bay.example.invalid/two"
  function renderTrackers(supported: boolean) {
    mocks.tab[0] = "trackers"
    mocks.capabilities = { ...mocks.empty, data: { supportsTrackerEditing: supported } }
    mocks.queries["torrent-trackers"] = {
      ...mocks.empty,
      data: ["** [DHT] **", "https://bay.example.invalid/one", url].map(url => ({ url, status: 2, msg: "" })),
    }
    const client = new QueryClient()
    const write = vi.spyOn(api, "bulkAction").mockResolvedValue(undefined)
    const panel = (id: number) => (
      <QueryClientProvider client={client}>
        <TorrentDetailsPanel instanceId={id} torrent={{ ...torrent, hash }} layout="mobile" />
      </QueryClientProvider>
    )
    const { rerender } = render(panel(1))
    return { write, switchInstance: () => rerender(panel(2)) }
  }

  it("removes only the chosen URL on one torrent after confirmation", async () => {
    const { write } = renderTrackers(true)
    const row = await screen.findByText(url)
    expect(screen.getByRole("tab", { name: /detailsPanel.tabs.trackers/ }).textContent).toContain("2")
    fireEvent.click(row)
    fireEvent.click(await screen.findByRole("menuitem", { name: "trackerContextMenu.remove" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(dialog.textContent).toContain(url)
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole("button", { name: "trackerContextMenu.confirm" }))
    await vi.waitFor(() => expect(write).toHaveBeenCalledWith(1, { hashes: [hash], action: "removeTrackers", trackerURLs: url }))
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  })

  it("dismisses a removal when the same torrent opens on another instance", async () => {
    const { write, switchInstance } = renderTrackers(true)
    fireEvent.click(await screen.findByText(url))
    fireEvent.click(await screen.findByRole("menuitem", { name: "trackerContextMenu.remove" }))
    await screen.findByRole("alertdialog")
    switchInstance()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(write).not.toHaveBeenCalled()
  })

  it("disables removal on a Web API without tracker editing", async () => {
    renderTrackers(false)
    fireEvent.click(await screen.findByText(url))
    const remove = await screen.findByRole("menuitem", { name: /trackerContextMenu.remove/ })
    expect(remove.getAttribute("aria-disabled")).toBe("true")
  })
})
