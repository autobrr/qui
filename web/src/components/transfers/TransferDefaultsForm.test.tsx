/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { TransferDefaults } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferDefaultsForm } from "./TransferDefaultsForm"

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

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
  cleanup()
  vi.clearAllMocks()
})

function renderForm(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TransferDefaultsForm />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function pick(label: string, option: string) {
  fireEvent.keyDown(await screen.findByRole("combobox", { name: label }), { key: "Enter" })
  fireEvent.click(await screen.findByRole("option", { name: option }))
}

describe("TransferDefaultsForm", () => {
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

  it("waits for a fresh instance list before it shows the form, so a saved target missing from an older list stays", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(["instances"], [{ id: 1, name: "seedbox" }])
    stored = { ...factory, targetInstanceId: 2 }
    let fail = true
    let answer: () => void = () => {}
    const fresh = new Promise<void>(resolve => { answer = resolve })
    server.use(http.get("*/api/instances", async () => {
      await fresh
      return fail ? HttpResponse.json({ error: "down" }, { status: 500 }) : HttpResponse.json([{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }])
    }))
    renderForm(client)
    await waitFor(() => expect(client.getQueryState(["transferDefaults"])?.status).toBe("success"))
    expect(screen.queryByRole("combobox", { name: "Target instance" })).toBeNull()

    answer()
    await screen.findByText("This section did not load.")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()

    fail = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("homelab"))
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true)
  })

  it("reads the instances after the defaults, so a target added just before the defaults read stays", async () => {
    let added = false
    let asked = false
    let answer: () => void = () => {}
    const answered = new Promise<void>(resolve => { answer = resolve })
    server.use(
      http.get("*/api/instances", () => HttpResponse.json(added ? [{ id: 1, name: "seedbox" }, { id: 2, name: "homelab" }] : [{ id: 1, name: "seedbox" }])),
      http.get("*/api/transfers/defaults", async () => {
        asked = true
        await answered
        return HttpResponse.json({ ...factory, targetInstanceId: 2 })
      })
    )
    renderForm()
    await waitFor(() => expect(asked).toBe(true))
    added = true
    answer()
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Target instance" }).textContent).toContain("homelab"))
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
})
