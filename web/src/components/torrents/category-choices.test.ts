/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { type IncognitoView, useIncognito } from "@/lib/incognito"
import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { listCategoryChoices } from "./category-choices"

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

function view(on: boolean): IncognitoView {
  incognito.on = on
  return renderHook(() => useIncognito()).result.current
}

const categories = {
  "planted-tv": { name: "planted-tv", savePath: "" },
  "planted-tv/anime": { name: "planted-tv/anime", savePath: "" },
  "planted-movies": { name: "planted-movies", savePath: "" },
}

describe("listCategoryChoices", () => {
  it("shows the last segment and the full path with incognito mode off", () => {
    expect(listCategoryChoices(categories, true, "", view(false))).toEqual([
      { name: "planted-movies", displayName: "planted-movies", fullName: "planted-movies", level: 0 },
      { name: "planted-tv", displayName: "planted-tv", fullName: "planted-tv", level: 0 },
      { name: "planted-tv/anime", displayName: "anime", fullName: "planted-tv/anime", level: 1 },
    ])
  })

  it.each([false, true])("shows only fake names in incognito mode, subcategories %s", (useSubcategories) => {
    const fake = view(true)
    const choices = listCategoryChoices(categories, useSubcategories, "", fake)
    expect(choices.map(choice => choice.name).sort()).toEqual(Object.keys(categories).sort())
    for (const choice of choices) {
      expect(choice.displayName).toBe(fake.category(choice.name))
      expect(choice.fullName).toBe(fake.category(choice.name))
    }
  })

  it("finds a category by the fake name it shows", () => {
    const fake = view(true)
    const choices = listCategoryChoices(categories, false, fake.category("planted-movies"), fake)
    expect(choices.map(choice => choice.name)).toEqual(["planted-movies"])
  })

  it("keeps the parent of a subcategory that matches", () => {
    const choices = listCategoryChoices(categories, true, "anime", view(false))
    expect(choices.map(choice => choice.name)).toEqual(["planted-tv", "planted-tv/anime"])
  })
})
