/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useIncognito } from "@/lib/incognito"
import { CreateCategoryDialog, DeleteEmptyCategoriesDialog, DeleteUnusedTagsDialog, EditCategoryDialog } from "./TagCategoryManagement"
import "@/i18n"

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => {
  const off: [boolean, (value: boolean) => void] = [false, () => {}]
  const on: [boolean, (value: boolean) => void] = [true, () => {}]
  return { useIncognitoMode: () => incognito.on ? on : off }
})

const createCategory = vi.hoisted(() => vi.fn(async () => ({})))
const editCategory = vi.hoisted(() => vi.fn(async () => ({})))
const removeCategories = vi.hoisted(() => vi.fn<() => Promise<void>>(async () => {}))
const deleteTags = vi.hoisted(() => vi.fn<() => Promise<void>>(async () => {}))
vi.mock("@/lib/api", () => ({ api: { createCategory, editCategory, removeCategories, deleteTags } }))

afterEach(() => {
  incognito.on = false
  createCategory.mockReset().mockResolvedValue({})
  editCategory.mockReset().mockResolvedValue({})
  removeCategories.mockReset().mockResolvedValue(undefined)
  deleteTags.mockReset().mockResolvedValue(undefined)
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

  it("keeps the typed text while closed and starts over on each open", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const dialog = (open: boolean, parent?: string) => (
      <QueryClientProvider client={client}>
        <CreateCategoryDialog open={open} onOpenChange={vi.fn()} instanceId={1} parent={parent} />
      </QueryClientProvider>
    )
    const { rerender } = render(dialog(true, "Planted Parent"))
    const name = () => document.getElementById("categoryName") as HTMLInputElement
    const savePath = () => document.getElementById("savePath") as HTMLInputElement

    fireEvent.change(name(), { target: { value: "Planted Parent/HD" } })
    fireEvent.change(savePath(), { target: { value: "/srv/planted/hd" } })
    rerender(dialog(true, "Planted Parent"))
    expect(name().value).toBe("Planted Parent/HD")

    rerender(dialog(true, "Other Parent"))
    expect(name().value).toBe("Other Parent/")
    expect(savePath().value).toBe("")

    fireEvent.change(name(), { target: { value: "Other Parent/SD" } })
    rerender(dialog(false, "Other Parent"))
    rerender(dialog(true, "Other Parent"))
    expect(name().value).toBe("Other Parent/")
  })
})

describe("EditCategoryDialog", () => {
  function renderEditDialog() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const onOpenChange = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <EditCategoryDialog open onOpenChange={onOpenChange} instanceId={1} category={{ name: "planted-movies", savePath: "/srv/planted/movies" }} />
      </QueryClientProvider>
    )
    return { input: document.getElementById("editSavePath") as HTMLInputElement, save: screen.getByRole("button", { name: "Save" }), onOpenChange }
  }

  it("starts with the current path, and saves only a changed one", async () => {
    const { input, save, onOpenChange } = renderEditDialog()
    expect(input.value).toBe("/srv/planted/movies")
    expect(save.hasAttribute("disabled")).toBe(true)

    fireEvent.change(input, { target: { value: "/srv/planted/films" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    expect(onOpenChange).toHaveBeenCalledWith(false)
    await vi.waitFor(() => expect(editCategory).toHaveBeenCalledWith(1, "planted-movies", "/srv/planted/films"))
  })

  it("keeps the path out of the field in incognito mode", () => {
    incognito.on = true
    const { input, save } = renderEditDialog()

    expect(input.value).toBe("")
    expect(input.placeholder).not.toContain("planted")
    expect(save.hasAttribute("disabled")).toBe(true)
  })
})

describe("EmptyCleanupDialog branch", () => {
  it("renders a regular dialog with no destructive button when nothing is unused", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { unmount } = render(
      <QueryClientProvider client={client}>
        <DeleteEmptyCategoriesDialog open onOpenChange={vi.fn()} instanceId={1} categories={{}} />
      </QueryClientProvider>
    )
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Remove/i })).toBeNull()
    unmount()

    render(
      <QueryClientProvider client={client}>
        <DeleteUnusedTagsDialog open onOpenChange={vi.fn()} instanceId={1} tags={[]} />
      </QueryClientProvider>
    )
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Delete/i })).toBeNull()
  })

  it("keeps cleanup confirm locked while pending and open after a failed delete", async () => {
    let settle: { resolve: () => void; reject: (error: Error) => void } = { resolve: () => {}, reject: () => {} }
    removeCategories.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
      settle = { resolve, reject }
    }))
    const onOpenChange = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

    render(
      <QueryClientProvider client={client}>
        <DeleteEmptyCategoriesDialog
          open
          onOpenChange={onOpenChange}
          instanceId={1}
          categories={{ stale: { name: "stale", savePath: "" } }}
        />
      </QueryClientProvider>
    )

    fireEvent.click(screen.getByRole("button", { name: /Remove/i }))
    await waitFor(() => expect(removeCategories).toHaveBeenCalledWith(1, ["stale"]))

    const dialog = screen.getByRole("alertdialog")
    expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true)
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(onOpenChange).not.toHaveBeenCalled()

    await act(async () => settle.reject(new Error("refused")))
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(false))
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: /Remove/i }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
})
