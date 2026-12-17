/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { TooltipProvider } from "@/components/ui/tooltip"
import { AddFailedError } from "@/lib/add-torrent-answer"
import { api } from "@/lib/api"
import { useIncognito } from "@/lib/incognito"
import type { AppPreferences } from "@/types"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AddTorrentDialog, type AddTorrentDropPayload } from "./AddTorrentDialog"

const { metadataResult, incognito, pathSuggestions } = vi.hoisted(() => ({
  metadataResult: { data: undefined as { categories: Record<string, never>; tags: string[] } | undefined },
  incognito: { on: false, showValues: false },
  pathSuggestions: { entries: [] as string[] },
}))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

vi.mock("@/lib/api", () => ({ api: {
  addTorrent: vi.fn(),
  checkTorrentDuplicates: vi.fn(),
  getInstancePreferenceView: vi.fn(),
} }))
vi.mock("@/hooks/useInstanceMetadata", () => ({ useInstanceMetadata: () => metadataResult }))
vi.mock("@/hooks/useInstanceCapabilities", () => ({ useInstanceCapabilities: () => ({ data: { supportsTorrentTmpPath: true, supportsPathAutocomplete: pathSuggestions.entries.length > 0 } }) }))
vi.mock("@/hooks/usePathAutocomplete", () => ({
  usePathAutocomplete: (onSelect: (path: string) => void) => ({
    suggestions: pathSuggestions.entries,
    showSuggestions: pathSuggestions.entries.length > 0,
    highlightedIndex: -1,
    handleSelect: onSelect,
    handleInputChange: () => {},
    handleKeyDown: () => {},
    inputRef: { current: null },
    listRef: { current: null },
  }),
}))
vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => incognito.showValues && values ? [key, ...Object.values(values)].join(" ") : key }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  metadataResult.data = undefined
  incognito.on = false
  incognito.showValues = false
  pathSuggestions.entries = []
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

const preferences = {
  auto_tmm_enabled: false,
  save_path: "/data/complete",
  torrent_content_layout: "Subfolder",
  temp_path_enabled: true,
  temp_path: "/data/incomplete",
} as AppPreferences

const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567"

function renderColdDialog() {
  vi.mocked(api.checkTorrentDuplicates).mockResolvedValue({ duplicates: [] })
  vi.mocked(api.addTorrent).mockResolvedValue({ added: 1, failed: 0, message: "" })
  vi.mocked(api.getInstancePreferenceView).mockReturnValue(new Promise(() => {}))

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const dialog = (dropPayload: AddTorrentDropPayload | null) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <AddTorrentDialog instanceId={1} open onOpenChange={() => {}} dropPayload={dropPayload} />
      </TooltipProvider>
    </QueryClientProvider>
  )

  const ui = render(dialog({ type: "url", urls: [magnet] }))
  return {
    ...ui,
    resolvePreferences(resolved: AppPreferences) {
      client.setQueryData(["instance-preferences", 1], resolved)
      ui.rerender(dialog(null))
    },
    openMoreOptions() {
      fireEvent.click(ui.getByRole("button", { name: /addTorrentDialog\.options\.moreOptions/ }))
    },
  }
}

it("shows fake default paths in incognito mode and still adds to the real ones", async () => {
  incognito.on = true
  const fake = renderHook(() => useIncognito()).result.current
  const ui = renderColdDialog()
  ui.resolvePreferences(preferences)
  ui.openMoreOptions()

  const savePath = await waitFor(() => ui.getByLabelText("addTorrentDialog.options.savePath") as HTMLInputElement)
  const tempPath = ui.getByLabelText("addTorrentDialog.options.tempPath") as HTMLInputElement
  expect(savePath.value).toBe("")
  expect(savePath.placeholder).toBe(fake.savePath("/data/complete"))
  expect(tempPath.value).toBe("")
  expect(tempPath.placeholder).toBe(fake.savePath("/data/incomplete"))
  expect(document.body.innerHTML).not.toContain("/data/")

  fireEvent.click(ui.getByRole("button", { name: "addTorrentDialog.footer.add" }))
  await waitFor(() => expect(api.addTorrent).toHaveBeenCalled())
  expect(vi.mocked(api.addTorrent).mock.calls[0][1]).toMatchObject({ savePath: "/data/complete" })
})

it("keeps a typed path that starts with the default path in incognito mode", async () => {
  incognito.on = true
  const ui = renderColdDialog()
  ui.resolvePreferences(preferences)
  ui.openMoreOptions()

  const savePath = await waitFor(() => ui.getByLabelText("addTorrentDialog.options.savePath") as HTMLInputElement)
  const tempPath = ui.getByLabelText("addTorrentDialog.options.tempPath") as HTMLInputElement
  for (const input of [savePath, tempPath]) {
    for (const char of "/data/complete/planted") fireEvent.change(input, { target: { value: input.value + char } })
  }
  expect(savePath.value).toBe("/data/complete/planted")
  expect(tempPath.value).toBe("/data/complete/planted")

  fireEvent.click(ui.getByRole("button", { name: "addTorrentDialog.footer.add" }))
  await waitFor(() => expect(api.addTorrent).toHaveBeenCalled())
  expect(vi.mocked(api.addTorrent).mock.calls[0][1]).toMatchObject({ savePath: "/data/complete/planted" })
})

it("keeps a picked path suggestion hidden in incognito mode and adds to its real path", async () => {
  incognito.on = true
  pathSuggestions.entries = ["/srv/planted/movies/"]
  const fake = renderHook(() => useIncognito()).result.current
  const ui = renderColdDialog()
  ui.resolvePreferences(preferences)
  ui.openMoreOptions()

  const savePath = await waitFor(() => ui.getByLabelText("addTorrentDialog.options.savePath") as HTMLInputElement)
  const tempPath = ui.getByLabelText("addTorrentDialog.options.tempPath") as HTMLInputElement
  for (const suggestion of ui.getAllByText(fake.savePath("/srv/planted/movies/"))) fireEvent.click(suggestion)
  for (const input of [savePath, tempPath]) {
    expect(input.value).toBe("")
    expect(input.placeholder).toBe(fake.savePath("/srv/planted/movies/"))
  }
  expect(document.body.innerHTML).not.toContain("planted")

  fireEvent.click(ui.getByRole("button", { name: "addTorrentDialog.footer.add" }))
  await waitFor(() => expect(api.addTorrent).toHaveBeenCalled())
  expect(vi.mocked(api.addTorrent).mock.calls[0][1]).toMatchObject({ savePath: "/srv/planted/movies/", downloadPath: "/srv/planted/movies/" })

  for (const input of [savePath, tempPath]) {
    for (const char of "/srv/planted/movies/x") fireEvent.change(input, { target: { value: input.value + char } })
    expect(input.value).toBe("/srv/planted/movies/x")
  }
})

it("shows the fake save path of a category in incognito mode", async () => {
  incognito.on = true
  incognito.showValues = true
  const fake = renderHook(() => useIncognito()).result.current
  metadataResult.data = { categories: { planted: { name: "planted", savePath: "/srv/planted" } } as never, tags: [] }
  const ui = renderColdDialog()
  ui.resolvePreferences({ ...preferences, auto_tmm_enabled: true })

  fireEvent.click(ui.getByRole("combobox", { name: "addTorrentDialog.options.category" }))
  fireEvent.click(await waitFor(() => ui.getByRole("option", { name: new RegExp(fake.category("planted")) })))

  await waitFor(() => expect(document.body.textContent).toContain(`addTorrentDialog.options.categorySavePath ${fake.savePath("/srv/planted")}`))
  expect(document.body.innerHTML).not.toContain("planted")
})

it("shows a fake name for the torrent already in qBittorrent in incognito mode", async () => {
  incognito.on = true
  incognito.showValues = true
  const fake = renderHook(() => useIncognito()).result.current
  const existing = { hash: "0123456789abcdef0123456789abcdef01234567", name: "Planted.Movie.2024.1080p.WEB-DL-GRP" }
  const ui = renderColdDialog()
  vi.mocked(api.addTorrent).mockRejectedValue(new AddFailedError(`Failed to add all torrents: Already in qBittorrent as "${existing.name}"`, {
    message: "",
    added: 0,
    failed: 1,
    failedURLs: [{ url: magnet, error: `Already in qBittorrent as "${existing.name}"`, existing }],
  }))
  ui.resolvePreferences(preferences)

  fireEvent.click(ui.getByRole("button", { name: "addTorrentDialog.footer.add" }))

  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  const shown = JSON.stringify(vi.mocked(toast.error).mock.calls)
  expect(shown).toContain(`addTorrentDialog.toast.alreadyInQBittorrent ${fake.torrentName(existing)}`)
  expect(shown).not.toContain("Planted")
  expect(document.body.innerHTML).not.toContain("Planted")
})
