/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useIncognito } from "@/lib/incognito"
import { CreateCategoryDialog } from "./TagCategoryManagement"
import "@/i18n"

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognito.on ? on : off }
})

const createCategory = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock("@/lib/api", () => ({ api: { createCategory } }))

afterEach(() => {
  incognito.on = false
  createCategory.mockClear()
})

function renderSubcategoryDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CreateCategoryDialog open onOpenChange={vi.fn()} instanceId={1} parent="Planted Parent" />
    </QueryClientProvider>
  )
}

function createWith(suffix: string) {
  const input = screen.getByLabelText("Subcategory Name")
  fireEvent.change(input, { target: { value: suffix } })
  fireEvent.click(screen.getByRole("button", { name: "Create" }))
}

describe("CreateCategoryDialog subcategory", () => {
  it("starts the name with the parent", () => {
    renderSubcategoryDialog()

    expect(screen.getByLabelText("Subcategory Name").getAttribute("value")).toBe("Planted Parent/")
    expect(document.body.textContent).toContain("Planted Parent")
  })

  it("hides the parent in incognito mode and still creates the subcategory under it", async () => {
    incognito.on = true
    renderSubcategoryDialog()

    const fakeParent = renderHook(() => useIncognito()).result.current.category("Planted Parent")
    expect(document.body.textContent).not.toContain("Planted Parent")
    expect(document.body.textContent).toContain(fakeParent)
    expect(screen.getByLabelText("Subcategory Name").getAttribute("value")).toBe("")

    createWith("HD")

    await vi.waitFor(() => expect(createCategory).toHaveBeenCalledWith(1, "Planted Parent/HD", undefined))
  })
})
