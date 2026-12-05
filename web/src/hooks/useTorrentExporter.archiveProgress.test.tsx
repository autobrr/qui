/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/api", () => ({
  api: {
    exportTorrent: vi.fn(),
    exportTorrentsArchive: vi.fn(),
    getTorrents: vi.fn(),
  },
}))

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => "archive-toast"),
  },
}))

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts && "done" in opts) return `${key}/${opts.done}/${opts.total}`
      return opts && "count" in opts ? `${key}/${opts.count}` : key
    },
  }),
}))

import { api } from "@/lib/api"
import { useTorrentExporter } from "@/hooks/useTorrentExporter"
import { makeTorrent } from "@/test/mockTorrent"
import { toast } from "sonner"

const mockedApi = vi.mocked(api, true)
const mockedToast = vi.mocked(toast, true)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("URL", { createObjectURL: vi.fn(() => "blob:mock-url"), revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
})

describe("useTorrentExporter archive progress", () => {
  it("counts the received archive entries in the loading toast, up to the number of torrents", async () => {
    mockedApi.exportTorrentsArchive.mockImplementation(async (_targets, onEntry) => {
      onEntry(1)
      onEntry(11)
      onEntry(12)
      return { blob: new Blob(["zip"]), filename: "qui-torrents.zip" }
    })
    const torrents = Array.from({ length: 11 }, (_, index) => makeTorrent({ hash: `hash-${index}` }))

    const { result } = renderHook(() => useTorrentExporter({ instanceId: 7 }))
    await act(async () => {
      await result.current.exportTorrents({ kind: "ticks", hashes: torrents.map(torrent => torrent.hash), count: torrents.length, previewTorrents: torrents })
    })

    expect(mockedToast.loading.mock.calls).toEqual([
      ["contextMenu.exportTorrents/11"],
      ["contextMenu.toast.exportingProgress/1/11", { id: "archive-toast" }],
      ["contextMenu.toast.exportingProgress/11/11", { id: "archive-toast" }],
      ["contextMenu.toast.exportingProgress/11/11", { id: "archive-toast" }],
    ])
    expect(mockedToast.success).toHaveBeenCalledWith("creationTasks.toast.downloadStarted", { id: "archive-toast" })
  })
})
