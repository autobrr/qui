/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { useIncognito } from "@/lib/incognito"
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CategoryPicker, TagPicker } from "./AddTorrentPickers"

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
const incognito = vi.hoisted(() => ({ on: true }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  incognito.on = true
})

const fake = () => renderHook(() => useIncognito()).result.current

describe("CategoryPicker in incognito mode", () => {
  const categories = {
    "planted-movies": { name: "planted-movies", savePath: "/srv/planted/movies" },
    "planted-tv/anime": { name: "planted-tv/anime", savePath: "/srv/planted/anime" },
  }

  it("shows fake categories and save paths", () => {
    const view = fake()
    render(<CategoryPicker categories={categories} value="planted-movies" onChange={() => {}} />)
    fireEvent.click(screen.getByRole("combobox"))

    const text = document.body.textContent ?? ""
    expect(text).not.toContain("planted")
    expect(text).toContain(view.category("planted-movies"))
    expect(text).toContain(view.category("planted-tv/anime"))
    expect(text).toContain(view.savePath("/srv/planted/movies"))
  })

  it("finds a category by the fake name it shows", () => {
    const view = fake()
    const onChange = vi.fn()
    render(<CategoryPicker categories={categories} value="" onChange={onChange} />)
    fireEvent.click(screen.getByRole("combobox"))
    fireEvent.change(screen.getByPlaceholderText("addTorrentDialog.options.searchCategories"), { target: { value: view.category("planted-tv/anime") } })
    fireEvent.click(screen.getByText(view.category("planted-tv/anime")))

    expect(onChange).toHaveBeenCalledWith("planted-tv/anime")
  })
})

describe("TagPicker in incognito mode", () => {
  it("shows fake tags in the list and on the chips", () => {
    const view = fake()
    render(<TagPicker availableTags={["planted-tag", "planted-other"]} value={["planted-tag"]} onChange={() => {}} />)
    fireEvent.click(screen.getByRole("button", { name: /addTorrentDialog\.options\.addTags/ }))

    const text = document.body.textContent ?? ""
    expect(text).not.toContain("planted")
    expect(text).toContain(view.tag("planted-tag"))
    expect(text).toContain(view.tag("planted-other"))
  })

  it("finds a tag by the fake name it shows and picks the real one", () => {
    const view = fake()
    const onChange = vi.fn()
    render(<TagPicker availableTags={["planted-tag", "planted-other"]} value={[]} onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: /addTorrentDialog\.options\.addTags/ }))
    fireEvent.change(screen.getByPlaceholderText("addTorrentDialog.options.tagsPlaceholder"), { target: { value: view.tag("planted-tag") } })
    expect(screen.queryByText(view.tag("planted-other"))).toBeNull()
    fireEvent.click(screen.getByRole("option", { name: view.tag("planted-tag") }))

    expect(onChange).toHaveBeenCalledWith(["planted-tag"])
  })
})
