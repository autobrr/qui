/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { render, renderHook, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIncognito } from "@/lib/incognito"
import { CategoryTree } from "./CategoryTree"
import "@/i18n"

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognito.on ? on : off }
})

afterEach(() => {
  incognito.on = false
})

const categories = {
  "Planted Alpha": { name: "Planted Alpha", savePath: "" },
  "Planted Bravo": { name: "Planted Bravo", savePath: "" },
}

const noop = () => {}

function renderTree(searchTerm: string) {
  return render(
    <TooltipProvider>
      <CategoryTree
        categories={categories}
        counts={{}}
        useSubcategories={false}
        collapsedCategories={new Set()}
        onToggleCollapse={noop}
        searchTerm={searchTerm}
        getCategoryState={() => "neutral"}
        getCheckboxState={() => false}
        onCategoryCheckboxChange={noop}
        onCreateSubcategory={noop}
        onEditCategory={noop}
        onDeleteCategory={noop}
        getCategoryCount={() => "0"}
      />
    </TooltipProvider>
  )
}

describe("CategoryTree search", () => {
  it("finds a category by the fake name that incognito mode shows", () => {
    incognito.on = true
    const fake = renderHook(() => useIncognito()).result.current
    const shown = fake.category("Planted Bravo")
    const other = fake.category("Planted Alpha")

    renderTree(shown)

    expect(screen.getByText(shown)).toBeTruthy()
    expect(screen.queryByText(other)).toBeNull()
  })

  it("finds a category by its real name with incognito mode off", () => {
    renderTree("bravo")

    expect(screen.getByText("Planted Bravo")).toBeTruthy()
    expect(screen.queryByText("Planted Alpha")).toBeNull()
  })
})
