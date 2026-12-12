/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import { useInstances } from "@/hooks/useInstances"
import { useIncognito } from "@/lib/incognito"
import type { TransferDefaults } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferDefaultsForm } from "./TransferDefaultsForm"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const incognito = vi.hoisted(() => ({ on: false }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [incognito.on, () => {}] }))

const factory: TransferDefaults = {
  targetInstanceId: null, savePath: "", savePathFromSource: false, category: "", categoryFromSource: true, tags: [], tagsFromSource: true,
  leaveCrossSeeds: false, after: "removeWithFiles", leaveStopped: false, way: "auto",
}

let stored: TransferDefaults
let saved: TransferDefaults[]

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  stored = structuredClone(factory)
  saved = []
  server.use(
    http.get("*/api/instances", () => HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])),
    http.get("*/api/instances/:id/categories", () => HttpResponse.json({})),
    http.get("*/api/instances/:id/tags", () => HttpResponse.json([])),
    http.get("*/api/transfers/defaults", () => HttpResponse.json(stored)),
    http.put("*/api/transfers/defaults", async ({ request }) => {
      const body = await request.json() as TransferDefaults
      saved.push(body)
      stored = body
      return HttpResponse.json(stored)
    })
  )
})

afterEach(() => {
  incognito.on = false
  cleanup()
  vi.clearAllMocks()
})

function SettingsPage() {
  useInstances()
  return <TransferDefaultsForm />
}

function renderForm(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SettingsPage />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function pick(label: string, option: string) {
  fireEvent.keyDown(await screen.findByRole("combobox", { name: label }), { key: "Enter" })
  fireEvent.click(await screen.findByRole("option", { name: option }))
}

describe("TransferDefaultsForm", () => {
  it("masks saved paths and tags in incognito mode and submits the real values", async () => {
    incognito.on = true
    const fake = renderHook(() => useIncognito()).result.current
    const fields = { savePath: "/private-library", tags: ["private-first", "private-second"] }
    stored = { ...factory, ...fields, tagsFromSource: false }
    renderForm()
    const path = await screen.findByRole<HTMLInputElement>("textbox", { name: /^Save path/ })
    const tags = screen.getByRole<HTMLInputElement>("textbox", { name: /tags/i })
    expect([path.value, tags.value]).toEqual(["", ""])
    expect(path.placeholder).toBe(fake.savePath(fields.savePath))
    expect(tags.placeholder).toBe(fake.tags(fields.tags.join(", ")))
    expect(document.body.innerHTML).not.toContain("private-")
    fireEvent.click(screen.getByRole("switch", { name: "Move its cross-seeds too" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved[0]).toMatchObject(fields))
  })

  it.each(["deleteContent", "deleteWord"])("clears hidden paths and tags on %s", async inputType => {
    incognito.on = true
    stored = { ...factory, savePath: "/private-library", tags: ["private-tag"] }
    renderForm()
    const path = await screen.findByRole<HTMLInputElement>("textbox", { name: /^Save path/ })
    const tags = screen.getByRole<HTMLInputElement>("textbox", { name: /tags/i })
    fireEvent(path, new InputEvent("beforeinput", { inputType: `${inputType}Forward`, bubbles: true }))
    fireEvent(tags, new InputEvent("beforeinput", { inputType: `${inputType}Backward`, bubbles: true }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved[0]).toBeDefined())
    expect(saved[0]).toMatchObject({ savePath: "", tags: [] })
  })

  it("hides replacements after saving and preserves drafts when switching incognito mode", async () => {
    incognito.on = true
    stored = { ...factory, savePath: "/original", tags: ["first"] }
    const fake = renderHook(() => useIncognito()).result.current
    renderForm()
    const path = await screen.findByRole<HTMLInputElement>("textbox", { name: /^Save path/ })
    const tags = screen.getByRole<HTMLInputElement>("textbox", { name: /tags/i })
    const toggleOption = screen.getByRole("switch", { name: "Move its cross-seeds too" })
    fireEvent.change(path, { target: { value: "/replacement" } })
    expect(path.value).toBe("/replacement")
    expect(tags.value).toBe("")
    incognito.on = false
    fireEvent.click(toggleOption)
    expect([path.value, tags.value]).toEqual(["/replacement", "first"])
    fireEvent.change(tags, { target: { value: "edited" } })
    incognito.on = true
    fireEvent.click(toggleOption)
    expect([path.value, tags.value]).toEqual(["", ""])
    expect(tags.placeholder).toBe(fake.tag("edited"))
    fireEvent.change(path, { target: { value: "/final" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(path.placeholder).toBe(fake.savePath("/final")))
    expect(path.value).toBe("")
    expect(saved).toEqual([{ ...factory, savePath: "/final", tags: ["edited"] }])
  })

  it("shows the factory values with every option open, and saves a target and After the Transfer", async () => {
    renderForm()
    const save = await screen.findByRole<HTMLButtonElement>("button", { name: "Save" })
    expect(save.disabled).toBe(true)
    expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("No instance")
    expect(screen.getByRole("combobox", { name: "Category" }).textContent).toContain("Same as on the source")
    expect(screen.getByRole<HTMLInputElement>("switch", { name: "Move its cross-seeds too" }).getAttribute("aria-checked")).toBe("true")
    expect(document.activeElement?.tagName).not.toBe("INPUT")

    await pick("Target instance", "homelab")
    await pick("After the Transfer", "Remove the torrent from the source and keep its files")
    fireEvent.click(save)

    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toEqual({ ...factory, targetInstanceId: 2, after: "keepFiles" })
    await waitFor(() => expect(save.disabled).toBe(true))
  })

  it("shows the values of the server, not an older copy that this browser holds", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(["transferDefaults"], factory)
    stored = { ...factory, targetInstanceId: 2 }
    renderForm(client)
    expect((await screen.findByRole("combobox", { name: "Target instance" })).textContent).toContain("homelab")
  })

  it("clears a saved target with No instance", async () => {
    stored = { ...factory, targetInstanceId: 2 }
    renderForm()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("homelab"))
    await pick("Target instance", "No instance")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].targetInstanceId).toBeNull()
  })

  it("shows no form to save while the defaults on the server did not load, and shows them after Try again", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(["transferDefaults"], factory)
    stored = { ...factory, after: "keepFiles" }
    let fail = true
    server.use(http.get("*/api/transfers/defaults", () => fail ? HttpResponse.json({ error: "database is locked" }, { status: 500 }) : HttpResponse.json(stored)))
    renderForm(client)
    await screen.findByText("This section did not load.")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    fail = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect((await screen.findByRole("combobox", { name: "After the Transfer" })).textContent).toContain("keep its files")
  })

  it("says when the instances did not load", async () => {
    server.use(http.get("*/api/instances", () => HttpResponse.json({ error: "down" }, { status: 500 })))
    renderForm()
    expect(await screen.findByText("This section did not load.")).toBeTruthy()
  })

  it("names a saved target that the instance list of the page does not hold yet, keeps it on a save of another field, and shows it once the list has it", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(["instances"], [{ id: 1, name: "seedbox" }])
    stored = { ...factory, targetInstanceId: 2 }
    let answer: () => void = () => {}
    const relisted = new Promise<void>(resolve => { answer = resolve })
    server.use(http.get("*/api/instances", async () => {
      await relisted
      return HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])
    }))
    renderForm(client)
    expect((await screen.findByRole("combobox", { name: "Target instance" })).textContent).toContain("Instance 2")
    await pick("After the Transfer", "Remove the torrent from the source and keep its files")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toMatchObject({ targetInstanceId: 2, after: "keepFiles" })

    answer()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("homelab"))
  })

  it("clears a saved target that the instance list does not hold with No instance, and says when the list did not refresh", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(["instances"], [{ id: 1, name: "seedbox" }])
    stored = { ...factory, targetInstanceId: 2 }
    server.use(http.get("*/api/instances", () => HttpResponse.json({ error: "down" }, { status: 500 })))
    renderForm(client)
    await screen.findByText("Could not refresh. The values shown may be out of date.")
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
    await pick("Target instance", "No instance")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0].targetInstanceId).toBeNull()
  })

  it("keeps an edit made while a save runs", async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    server.use(http.put("*/api/transfers/defaults", async ({ request }) => {
      const body = await request.json() as TransferDefaults
      saved.push(body)
      await answered
      stored = body
      return HttpResponse.json(stored)
    }))
    renderForm()
    await pick("After the Transfer", "Remove the torrent from the source and keep its files")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved).toHaveLength(1))
    await pick("After the Transfer", "Remove the torrent and its files from the source")
    answer()
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(false))
    expect(screen.getByRole("combobox", { name: "After the Transfer" }).textContent).toContain("its files from the source")
  })

  it("shows what the server kept when it drops a target that was deleted during the save", async () => {
    server.use(http.put("*/api/transfers/defaults", async ({ request }) => {
      saved.push(await request.json() as TransferDefaults)
      stored = { ...saved[0], targetInstanceId: null }
      return HttpResponse.json(stored)
    }))
    renderForm()
    await pick("Target instance", "homelab")
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" })
    fireEvent.click(save)
    await waitFor(() => expect(saved).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("No instance"))
    expect(save.disabled).toBe(true)
  })

  it("masks the Category list and a saved category in incognito mode while saving the real category", async () => {
    incognito.on = true
    const savedCategory = "planted-saved-cat"
    const targetCategory = "planted-target-cat"
    const fake = renderHook(() => useIncognito()).result.current
    const fakeSaved = fake.category(savedCategory)
    const fakeTarget = fake.category(targetCategory)
    stored = { ...factory, targetInstanceId: 2, category: savedCategory, categoryFromSource: false }
    server.use(http.get("*/api/instances/:id/categories", () => HttpResponse.json({
      [savedCategory]: { name: savedCategory, savePath: "" },
      [targetCategory]: { name: targetCategory, savePath: "" },
    })))
    renderForm()

    const category = await screen.findByRole("combobox", { name: "Category" })
    expect(category.textContent).toContain(fakeSaved)
    expect(document.body.textContent).not.toContain(savedCategory)

    fireEvent.keyDown(category, { key: "Enter" })
    const option = await screen.findByRole("option", { name: fakeTarget })
    expect(document.body.textContent).not.toContain(savedCategory)
    expect(document.body.textContent).not.toContain(targetCategory)

    fireEvent.click(option)
    expect(category.textContent).toContain(fakeTarget)
    expect(document.body.textContent).not.toContain(targetCategory)

    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(saved).toHaveLength(1))
    expect(saved[0]).toMatchObject({ category: targetCategory, categoryFromSource: false })
  })
})
