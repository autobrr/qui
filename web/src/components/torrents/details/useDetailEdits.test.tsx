/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { describe, expect, it, vi } from "vitest"
import type { TorrentFile, TorrentTracker } from "@/types"

const mocks = vi.hoisted(() => ({
  setTorrentFilePriority: vi.fn(),
  renameTorrentFile: vi.fn(),
  renameTorrentFolder: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/api", () => ({ api: mocks }))
vi.mock("sonner", () => ({ toast: mocks.toast }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))

import { useDetailEdits, type SendBulkAction } from "./useDetailEdits"

const filesKey = ["torrent-files", 1, "abc"]
const trackersKey = ["torrent-trackers", 1, "abc"]
const files: TorrentFile[] = [
  { index: 0, name: "Show/a.mkv", priority: 1, size: 1, progress: 0, availability: 1, piece_range: [0, 0] },
  { index: 1, name: "Show/b.mkv", priority: 1, size: 1, progress: 0, availability: 1, piece_range: [0, 0] },
]
const tracker: TorrentTracker = { url: "https://old.invalid/announce", status: 2, msg: "", num_peers: 0, num_seeds: 0, num_leeches: 0, num_downloaded: 0 }

function deferred() {
  let resolve: () => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function setup(sendBulkAction: SendBulkAction = vi.fn(async () => ({}))) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  queryClient.setQueryData(filesKey, files)
  queryClient.setQueryData(trackersKey, [tracker])
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(() => useDetailEdits(1, sendBulkAction), { wrapper })
  return { queryClient, result }
}

describe("useDetailEdits", () => {
  it("shows a skipped file before the server answers, and puts it back when the request fails", async () => {
    const request = deferred()
    mocks.setTorrentFilePriority.mockReturnValueOnce(request.promise)
    const { queryClient, result } = setup()

    act(() => result.current.setFilePriority.mutate({ hash: "abc", indices: [1], priority: 0 }))

    await waitFor(() => expect(queryClient.getQueryData<TorrentFile[]>(filesKey)?.map(file => file.priority)).toEqual([1, 0]))
    expect(result.current.pendingFileIndices("abc").has(1)).toBe(true)

    await act(async () => request.reject(new Error("qBittorrent refused")))

    await waitFor(() => expect(queryClient.getQueryData<TorrentFile[]>(filesKey)?.map(file => file.priority)).toEqual([1, 1]))
    expect(result.current.pendingFileIndices("abc").size).toBe(0)
    expect(mocks.toast.error).toHaveBeenCalledWith("qBittorrent refused")
  })

  it("shows the new file name before the server answers, and the old one after a failure", async () => {
    const request = deferred()
    mocks.renameTorrentFile.mockReturnValueOnce(request.promise)
    const { queryClient, result } = setup()

    act(() => result.current.renameFile.mutate({ hash: "abc", oldPath: "Show/a.mkv", newPath: "Show/c.mkv" }))

    await waitFor(() => expect(queryClient.getQueryData<TorrentFile[]>(filesKey)?.[0].name).toBe("Show/c.mkv"))

    await act(async () => request.reject(new Error("rename failed")))

    await waitFor(() => expect(queryClient.getQueryData<TorrentFile[]>(filesKey)?.[0].name).toBe("Show/a.mkv"))
  })

  it("shows the new tracker URL before the server answers, and the old one after a failure", async () => {
    const request = deferred()
    const sendBulkAction = vi.fn(() => request.promise)
    const { queryClient, result } = setup(sendBulkAction)

    act(() => result.current.editTracker.mutate({ hash: "abc", oldURL: tracker.url, newURL: "https://new.invalid/announce" }))

    await waitFor(() => expect(queryClient.getQueryData<TorrentTracker[]>(trackersKey)?.[0].url).toBe("https://new.invalid/announce"))
    expect(sendBulkAction).toHaveBeenCalledWith(1, { hashes: ["abc"], action: "editTrackers", trackerOldURL: tracker.url, trackerNewURL: "https://new.invalid/announce" })

    await act(async () => request.reject(new Error("edit failed")))

    await waitFor(() => expect(queryClient.getQueryData<TorrentTracker[]>(trackersKey)?.[0].url).toBe(tracker.url))
    expect(mocks.toast.error).toHaveBeenCalledWith("detailsPanel.toast.trackerUpdateFailed", { description: "edit failed" })
  })

  it("rolls a failed edit back without restoring a tracker removed in the meantime", async () => {
    const hash = "a".repeat(40)
    const key = ["torrent-trackers", 1, hash]
    const request = deferred()
    const { queryClient, result } = setup(vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue(undefined))
    const other = { ...tracker, url: tracker.url + "?other" }
    queryClient.setQueryData(key, [other, tracker])

    act(() => result.current.editTracker.mutate({ hash, oldURL: tracker.url, newURL: "https://new.invalid/announce" }))
    await waitFor(() => expect(result.current.editTracker.isPending).toBe(true))
    await act(async () => result.current.removeTracker.mutateAsync({ hash, url: other.url }))
    expect(queryClient.getQueryData(key)).toHaveLength(1)

    await act(async () => request.reject(new Error("edit failed")))
    await waitFor(() => expect(result.current.editTracker.isError).toBe(true))
    expect(queryClient.getQueryData(key)).toEqual([tracker])
  })

  it("keeps the existing tracker when an edit to its URL is refused", async () => {
    const hash = "a".repeat(40)
    const key = ["torrent-trackers", 1, hash]
    const { queryClient, result } = setup(vi.fn().mockRejectedValue(new Error("duplicate")))
    const other = { ...tracker, url: tracker.url + "?other" }
    queryClient.setQueryData(key, [tracker, other])

    act(() => result.current.editTracker.mutate({ hash, oldURL: tracker.url, newURL: other.url }))

    await waitFor(() => expect(result.current.editTracker.isError).toBe(true))
    expect(queryClient.getQueryData(key)).toEqual([tracker, other])
  })

  it("keeps a refused tracker and drops only the accepted URL on retry", async () => {
    const hash = "b".repeat(40)
    const key = ["torrent-trackers", 1, hash]
    const request = deferred()
    const { queryClient, result } = setup(vi.fn().mockReturnValueOnce(request.promise).mockResolvedValue(undefined))
    const other = { ...tracker, url: tracker.url + "?other" }
    queryClient.setQueryData(key, [tracker, other])
    const remove = () => result.current.removeTracker.mutate({ hash, url: tracker.url })

    act(remove)
    await act(async () => request.reject(new Error(tracker.url)))
    await waitFor(() => expect(result.current.removeTracker.isError).toBe(true))
    expect(mocks.toast.error).toHaveBeenCalledWith("detailsPanel.toast.trackerRemovalFailed")
    expect(queryClient.getQueryData(key)).toEqual([tracker, other])

    act(remove)
    await waitFor(() => expect(queryClient.getQueryData(key)).toEqual([other]))
    expect(queryClient.getQueryData(trackersKey)).toEqual([tracker])
  })
})
