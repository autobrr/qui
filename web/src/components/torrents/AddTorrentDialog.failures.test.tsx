/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { AddFailedError } from "@/lib/add-torrent-answer"
import { api } from "@/lib/api"
import type { AppPreferences } from "@/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AddTorrentDialog } from "./AddTorrentDialog"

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
  vi.mocked(api.checkTorrentDuplicates).mockResolvedValue({ duplicates: [] })
  vi.mocked(api.getInstancePreferenceView).mockReturnValue(new Promise(() => {}))
  vi.mocked(api.addTorrent).mockRejectedValue(new AddFailedError("Failed to add all torrents: qBittorrent rejected torrent URL", {
    message: "",
    added: 0,
    failed: 2,
    failedURLs: [
      { url: magnet, error: "Already in qBittorrent as \"Example.Movie.2024.1080p.WEB-DL-GRP\"", existing: { hash: "0123456789abcdef0123456789abcdef01234567", name: "Example.Movie.2024.1080p.WEB-DL-GRP" } },
      { url: refused, error: "qBittorrent rejected torrent URL" },
    ],
  }))
  const onOpenChange = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  client.setQueryData(["instance-preferences", 1], preferences)

  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <AddTorrentDialog instanceId={1} open onOpenChange={onOpenChange} dropPayload={{ type: "url", urls: [magnet, refused] }} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  fireEvent.click(ui.getByRole("button", { name: /^addTorrentDialog\.footer\.add/ }))

  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(toast.error).toHaveBeenCalledWith("addTorrentDialog.toast.failedMany 2", expect.objectContaining({
    description: [
      `${magnet}: addTorrentDialog.toast.alreadyInQBittorrent Example.Movie.2024.1080p.WEB-DL-GRP`,
      `${refused}: qBittorrent rejected torrent URL`,
    ].join("\n"),
  }))
  expect(onOpenChange).not.toHaveBeenCalledWith(false)
})
