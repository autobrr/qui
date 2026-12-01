/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { RenameTorrentFileDialog, SetCategoryDialog, SetLocationDialog, TagEditorDialog } from "@/components/torrents/TorrentDialogs"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIncognito } from "@/lib/incognito"
import { makeFilters } from "@/test/mockFilters"
import { makeTorrent } from "@/test/mockTorrent"
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  incognito: false,
  showValues: false,
  autocomplete: { suggestions: [] as string[], isLoading: false },
}))
const translation = vi.hoisted(() => ({ t: (key: string, values?: Record<string, unknown>) => mocks.showValues && values ? [key, ...Object.values(values)].join(" ") : key }))
vi.mock("react-i18next", () => ({
  useTranslation: () => translation,
}))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [mocks.incognito, () => {}] }))
const api = vi.hoisted(() => ({ getTorrentField: vi.fn(() => new Promise(() => {})) }))
vi.mock("@/lib/api", () => ({ api }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
}))
vi.mock("@/hooks/usePathAutocomplete", () => ({
  usePathAutocomplete: (onSelect: (path: string) => void) => ({ ...mocks.autocomplete, handleSelect: onSelect }),
}))

const noSuggestions = mocks.autocomplete
const autocompleteWithSuggestions = {
  suggestions: ["/srv/planted/movies/"],
  showSuggestions: true,
  highlightedIndex: -1,
  isLoading: false,
  handleInputChange: vi.fn(),
  handleKeyDown: vi.fn(),
  handleBlur: vi.fn(),
  inputRef: { current: null },
  listRef: { current: null },
}

afterEach(() => {
  cleanup()
  mocks.incognito = false
  mocks.showValues = false
  mocks.autocomplete = noSuggestions
})

function renderDialog(path: string) {
  render(
    <RenameTorrentFileDialog
      open
      onOpenChange={() => {}}
      files={[{ name: path }]}
      onConfirm={() => {}}
      initialPath={path}
    />
  )
  return document.getElementById("fileName") as HTMLInputElement
}

describe("RenameTorrentFileDialog", () => {
  it("selects only the base name, never the extension (#2107)", async () => {
    const name = "Movie.Name.2023.UHD.BluRay.2160p.DTS-HD.MA.5.1.HEVC.REMUX-GROUP.mkv"
    const input = renderDialog(`folder/${name}`)
    await waitFor(() => expect(input.selectionEnd).toBe(name.lastIndexOf(".")))
    expect(input.selectionStart).toBe(0)
    expect(input.value.slice(input.selectionEnd!)).toBe(".mkv")
    expect(input.selectionDirection).toBe("backward")
  })

  it("scrolls the input back to the start so the unselected extension is not hidden off-screen (#2107)", async () => {
    const name = "Movie.Name.2023.UHD.BluRay.2160p.DTS-HD.MA.5.1.HEVC.REMUX-GROUP.mkv"
    const input = renderDialog(`folder/${name}`)
    let scrollLeft = 500
    Object.defineProperty(input, "scrollLeft", {
      configurable: true,
      get: () => scrollLeft,
      set: (v: number) => { scrollLeft = v },
    })
    await waitFor(() => expect(input.selectionEnd).toBe(name.lastIndexOf(".")))
    expect(scrollLeft).toBe(0)
  })

  it("selects the whole name when there is no extension", async () => {
    const input = renderDialog("folder/NoExtensionFile")
    await waitFor(() => expect(input.selectionEnd).toBe("NoExtensionFile".length))
    expect(input.selectionStart).toBe(0)
  })
})

describe("TagEditorDialog", () => {
  it("reads the tags of a Select all selection one time while the request contents stay the same", () => {
    const onOpenChange = () => {}
    const props = (filters = makeFilters()) => ({
      open: true,
      onOpenChange,
      availableTags: [],
      selectedTorrents: [],
      hashCount: 7500,
      onConfirm: () => {},
      selectionRequest: { instanceId: 1, hashes: [], selectAll: true, filters, search: "", excludeHashes: [] },
    })
    const { rerender } = render(<TagEditorDialog {...props()} />)
    rerender(<TagEditorDialog {...props()} />)
    expect(api.getTorrentField).toHaveBeenCalledTimes(1)

    rerender(<TagEditorDialog {...props(makeFilters({ status: ["paused"] }))} />)
    expect(api.getTorrentField).toHaveBeenCalledTimes(2)
  })
  it("keeps the Select all tag read when the loaded rows change order", () => {
    api.getTorrentField.mockClear()
    const onOpenChange = () => {}
    const request = { instanceId: 1, hashes: [], selectAll: true, filters: makeFilters(), search: "", excludeHashes: [] }
    const rows = [makeTorrent({ hash: "h0", tags: "a" }), makeTorrent({ hash: "h1", tags: "b" })]
    const props = (selectedTorrents = rows) => ({
      open: true, onOpenChange, availableTags: [], selectedTorrents, hashCount: 7500, onConfirm: () => {}, selectionRequest: request,
    })
    const { rerender } = render(<TagEditorDialog {...props()} />)
    rerender(<TagEditorDialog {...props([rows[1], rows[0]])} />)
    expect(api.getTorrentField).toHaveBeenCalledTimes(1)
  })
})

describe("SetCategoryDialog", () => {
  function renderCategoryDialog(onConfirm = vi.fn(), initialCategory = "") {
    render(
      <SetCategoryDialog
        open
        onOpenChange={() => {}}
        availableCategories={{ anime: { name: "anime", savePath: "" }, movies: { name: "movies", savePath: "" } }}
        hashCount={1}
        onConfirm={onConfirm}
        initialCategory={initialCategory}
      />,
      { wrapper: TooltipProvider }
    )
    return { input: document.getElementById("newCategory") as HTMLInputElement, onConfirm }
  }
  const row = (name: string) => screen.getByRole("button", { name })

  it("keeps a typed name that extends an existing category", async () => {
    const { input, onConfirm } = renderCategoryDialog()
    await userEvent.type(input, "anime")
    expect(input.value).toBe("anime")
    expect(row("anime").classList.contains("bg-accent")).toBe(false)
    await userEvent.type(input, ".x")
    expect(input.value).toBe("anime.x")
    await userEvent.click(screen.getByText("dialogs.setCategory.setCategory"))
    expect(onConfirm).toHaveBeenCalledWith("anime.x")
  })

  it("confirms the typed name on Enter", async () => {
    const { input, onConfirm } = renderCategoryDialog()
    await userEvent.type(input, "anime.x{Enter}")
    expect(onConfirm).toHaveBeenCalledWith("anime.x")
  })

  it("selects a clicked row and empties the typed name", async () => {
    const { input, onConfirm } = renderCategoryDialog()
    await userEvent.type(input, "new")
    await userEvent.click(row("movies"))
    expect(row("movies").classList.contains("bg-accent")).toBe(true)
    expect(input.value).toBe("")
    await userEvent.type(input, "x")
    expect(row("movies").classList.contains("bg-accent")).toBe(false)
    await userEvent.type(input, "{Backspace}")
    await userEvent.click(row("anime"))
    await userEvent.click(screen.getByText("dialogs.setCategory.setCategory"))
    expect(onConfirm).toHaveBeenCalledWith("anime")
  })

  it("shows the full path of a subcategory on a tap, and the tap still selects it", () => {
    const touchWindow = window as Window & { ontouchstart?: unknown }
    touchWindow.ontouchstart = null
    try {
      render(
        <SetCategoryDialog
          open
          onOpenChange={() => {}}
          availableCategories={{ "A/shared": { name: "A/shared", savePath: "" }, "B/shared": { name: "B/shared", savePath: "" } }}
          hashCount={1}
          onConfirm={vi.fn()}
          useSubcategories
        />,
        { wrapper: TooltipProvider }
      )
      const first = screen.getAllByRole("button", { name: "shared" })[0]

      fireEvent.pointerDown(first, { pointerType: "touch" })
      fireEvent.pointerUp(first, { pointerType: "touch" })
      fireEvent.click(first)

      expect(screen.getByRole("tooltip").textContent).toContain("A/shared")
      expect(first.classList.contains("bg-accent")).toBe(true)
    } finally {
      vi.unstubAllGlobals()
      delete touchWindow.ontouchstart
    }
  })

  it("prefills a listed category on its row and an unlisted one in the field", () => {
    const { input } = renderCategoryDialog(vi.fn(), "movies")
    expect(row("movies").classList.contains("bg-accent")).toBe(true)
    expect(input.value).toBe("")
    cleanup()
    const unlisted = renderCategoryDialog(vi.fn(), "gone")
    expect(unlisted.input.value).toBe("gone")
  })
})

const fake = () => renderHook(() => useIncognito()).result.current

describe("SetCategoryDialog in incognito mode", () => {
  beforeEach(() => { mocks.incognito = true })
  const categories = { "planted-tv": { name: "planted-tv", savePath: "" }, "planted-tv/anime": { name: "planted-tv/anime", savePath: "" } }

  it("shows fake categories and confirms the real one behind a row", () => {
    const view = fake()
    const onConfirm = vi.fn()
    render(
      <SetCategoryDialog open onOpenChange={() => {}} availableCategories={categories} hashCount={1} onConfirm={onConfirm} useSubcategories />,
      { wrapper: TooltipProvider }
    )

    const text = document.body.textContent ?? ""
    expect(text).not.toContain("planted")
    expect(text).toContain(view.category("planted-tv"))
    expect(text).toContain(view.category("planted-tv/anime"))

    fireEvent.click(screen.getByRole("button", { name: view.category("planted-tv/anime") }))
    fireEvent.click(screen.getByText("dialogs.setCategory.setCategory"))
    expect(onConfirm).toHaveBeenCalledWith("planted-tv/anime")
  })

  it("keeps an unlisted current category out of the field", () => {
    render(
      <SetCategoryDialog open onOpenChange={() => {}} availableCategories={categories} hashCount={1} onConfirm={vi.fn()} initialCategory="planted-gone" />,
      { wrapper: TooltipProvider }
    )
    const input = document.getElementById("newCategory") as HTMLInputElement

    expect(input.value).toBe("")
    expect(input.placeholder).toBe(fake().category("planted-gone"))
  })
})

describe("TagEditorDialog in incognito mode", () => {
  beforeEach(() => {
    mocks.incognito = true
    mocks.showValues = true
  })
  it("shows fake tags in the list and in the summary of changes", async () => {
    const view = fake()
    render(
      <TagEditorDialog
        open
        onOpenChange={() => {}}
        availableTags={["planted-tag", "planted-keep"]}
        selectedTorrents={[makeTorrent({ hash: "a", tags: "planted-keep" })]}
        hashCount={1}
        onConfirm={vi.fn()}
      />
    )
    fireEvent.click(await screen.findByText(view.tag("planted-tag")))
    fireEvent.click(screen.getByText(view.tag("planted-keep")))

    await waitFor(() => expect(screen.getByText(/dialogs\.tagEditor\.removeEverywhere/).textContent).toContain(view.tag("planted-keep")))
    expect(screen.getByText(/dialogs\.tagEditor\.addEverywhere/).textContent).toContain(view.tag("planted-tag"))
    expect(document.body.textContent).not.toContain("planted")
  })
})

describe("SetLocationDialog in incognito mode", () => {
  beforeEach(() => {
    mocks.incognito = true
    mocks.autocomplete = autocompleteWithSuggestions
  })
  it("shows the current path as a fake placeholder and fake suggestions", () => {
    const view = fake()
    render(
      <SetLocationDialog open onOpenChange={() => {}} hashCount={1} onConfirm={vi.fn()} initialLocation="/srv/planted/tv" capabilities={{ supportsPathAutocomplete: true } as never} />
    )
    const input = document.getElementById("location") as HTMLInputElement

    expect(input.value).toBe("")
    expect(input.placeholder).toBe(view.savePath("/srv/planted/tv"))
    const text = document.body.textContent ?? ""
    expect(text).not.toContain("planted")
    expect(text).toContain(view.savePath("/srv/planted/movies/"))
  })

  it("keeps a picked suggestion hidden and confirms its real path", () => {
    const view = fake()
    const onConfirm = vi.fn()
    render(
      <SetLocationDialog open onOpenChange={() => {}} hashCount={1} onConfirm={onConfirm} initialLocation="/srv/planted/tv" capabilities={{ supportsPathAutocomplete: true } as never} />
    )
    const input = document.getElementById("location") as HTMLInputElement

    fireEvent.click(screen.getByText(view.savePath("/srv/planted/movies/")))

    expect(input.value).toBe("")
    expect(input.placeholder).toBe(view.savePath("/srv/planted/movies/"))
    expect(document.body.innerHTML).not.toContain("planted")
    fireEvent.click(screen.getByRole("button", { name: "dialogs.setLocation.confirm" }))
    expect(onConfirm).toHaveBeenCalledWith("/srv/planted/movies/")

    for (const char of "/srv/planted/movies/x") fireEvent.change(input, { target: { value: input.value + char } })
    expect(input.value).toBe("/srv/planted/movies/x")
  })
})
