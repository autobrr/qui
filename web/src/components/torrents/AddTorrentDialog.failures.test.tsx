/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { AddFailedError } from "@/lib/add-torrent-answer"
import { addFilesInBatches, BatchAddError } from "@/lib/add-torrent-files"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { AppPreferences } from "@/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AddTorrentDialog } from "./AddTorrentDialog"

const { incognito } = vi.hoisted(() => ({ incognito: { on: false } }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))
vi.mock("@/lib/add-torrent-files", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/add-torrent-files")>(), addFilesInBatches: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: {
  addTorrent: vi.fn(),
  checkTorrentDuplicates: vi.fn(),
  getInstancePreferenceView: vi.fn(),
} }))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => ({ data: undefined }) }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => ({ data: { supportsTorrentTmpPath: true, supportsPathAutocomplete: false } }) }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => values ? [key, ...Object.values(values)].join(" ") : key }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  incognito.on = false
  vi.resetAllMocks()
})

const preferences = {
  auto_tmm_enabled: false,
  save_path: "/data/complete",
  torrent_content_layout: "Subfolder",
  temp_path_enabled: true,
  temp_path: "/data/incomplete",
} as AppPreferences

const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"

it("lists each failed link with its reason, names the torrent already in qBittorrent, and stays open when every link fails", async () => {
  const refused = "magnet:?xt=urn:btih:89abcdef0123456789abcdef0123456789abcdef"
  const unlisted = "magnet:?xt=urn:btih:456789abcdef0123456789abcdef0123456789ab"
  vi.mocked(api.checkTorrentDuplicates).mockResolvedValue({ duplicates: [] })
  vi.mocked(api.getInstancePreferenceView).mockReturnValue(new Promise(() => {}))
  vi.mocked(api.addTorrent).mockRejectedValue(new AddFailedError("Failed to add all torrents: qBittorrent rejected torrent URL", {
    message: "",
    added: 0,
    failed: 3,
    failedURLs: [
      { url: magnet, error: "Already in qBittorrent as \"Example.Movie.2024.1080p.WEB-DL-GRP\"", existing: { hash: "0123456789abcdef0123456789abcdef01234567", name: "Example.Movie.2024.1080p.WEB-DL-GRP" } },
      { url: refused, error: "qBittorrent rejected torrent URL" },
      { url: unlisted, error: "" },
    ],
  }))
  const onOpenChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  client.setQueryData(["instance-preferences", 1], preferences)

  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={{ type: "url", urls: [magnet, refused, unlisted] }} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  fireEvent.click(ui.getByRole("button", { name: /^addTorrentDialog\.footer\.add/ }))

  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(toast.error).toHaveBeenCalledWith("addTorrentDialog.toast.failedMany 3", expect.objectContaining({
    description: [
      `${magnet}: addTorrentDialog.toast.alreadyInQBittorrent Example.Movie.2024.1080p.WEB-DL-GRP`,
      `${refused}: qBittorrent rejected torrent URL`,
      `${unlisted}: addTorrentDialog.toast.failedToAdd`,
    ].join("\n"),
  }))
  expect(onOpenChange).not.toHaveBeenCalledWith(false)
})

it("names the reason of a batch in which every file failed without the real name of the torrent already in qBittorrent in incognito mode", async () => {
  incognito.on = true
  const fake = renderHook(() => useIncognito()).result.current
  const existing = { hash: "0123456789abcdef0123456789abcdef01234567", name: "Planted.Movie.2024.1080p.WEB-DL-GRP" }
  const files = [new File(["x"], "Example.Show.S01E01.torrent"), new File(["x"], "Example.Show.S01E02.torrent")]
  const stopped = new AddFailedError(`Failed to add all torrents: Already in qBittorrent as "${existing.name}"`, {
    message: "",
    added: 0,
    failed: 1,
    failedFiles: [{ filename: files[1].name, error: `Already in qBittorrent as "${existing.name}"`, existing }],
  })
  vi.mocked(addFilesInBatches).mockRejectedValue(new BatchAddError(stopped.message, {
    added: 1, total: 2, batch: 2, batches: 2, unconfirmed: files.slice(1), failedFiles: stopped.answer.failedFiles ?? [],
  }, stopped))
  vi.mocked(api.checkTorrentDuplicates).mockResolvedValue({ duplicates: [] })
  vi.mocked(api.getInstancePreferenceView).mockReturnValue(new Promise(() => {}))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  client.setQueryData(["instance-preferences", 1], preferences)

  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <AddTorrentDialog instanceId={1} open onOpenChange={() => {}} dropPayload={{ type: "file", files }} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  fireEvent.click(await waitFor(() => ui.getByRole("button", { name: /^addTorrentDialog\.footer\.addCount/ })))

  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  const shown = JSON.stringify(vi.mocked(toast.error).mock.calls)
  expect(shown).toContain(`addTorrentDialog.toast.alreadyInQBittorrent ${fake.torrentName(existing)}`)
  expect(shown).not.toContain("Planted")
})
