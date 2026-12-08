/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import "@/i18n"
import type { TransferDefaults } from "@/lib/transfers-api"
import { server } from "@/test/msw/server"

import { TransferDefaultsForm } from "./TransferDefaultsForm"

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

afterEach(cleanup)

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
})
