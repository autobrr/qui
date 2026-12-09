/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { PERMISSION_AREAS } from "@/lib/api-key-permissions"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import { stubPhone } from "@/test/stubPhone"
import type { ApiKey, ApiKeyRequest } from "@/types"

const stubs = vi.hoisted(() => ({
  keys: [] as ApiKey[],
  instances: [] as { id: number; name: string }[],
  created: [] as unknown[],
  updated: [] as unknown[],
  updateGate: null as Promise<void> | null,
  deleteGate: null as Promise<void> | null,
  listGate: null as Promise<void> | null,
}))

vi.mock("@/lib/api", () => ({
  APIError: class extends Error {},
  api: {
    getApplicationInfo: async () => ({ authMode: "builtin" }),
    getApiKeys: async () => {
      await stubs.listGate
      return stubs.keys
    },
    getInstances: async () => stubs.instances,
    createApiKey: async (req: ApiKeyRequest) => {
      stubs.created.push(req)
      stubs.keys = [...stubs.keys, { id: 9, name: req.name, createdAt: "2026-01-02T00:00:00Z", permissions: req.permissions, instanceIds: req.instanceIds }]
      return { id: 9, key: "the-raw-key", name: req.name }
    },
    updateApiKey: async (id: number, req: ApiKeyRequest) => {
      stubs.updated.push(req)
      await stubs.updateGate
      stubs.keys = stubs.keys.map(key => key.id === id ? { ...key, ...req } : key)
      return stubs.keys.find(key => key.id === id)
    },
    deleteApiKey: async (id: number) => {
      await stubs.deleteGate
      stubs.keys = stubs.keys.filter(key => key.id !== id)
    },
  },
}))

import { TooltipProvider } from "@/components/ui/tooltip"
import { ApiKeysManager } from "./ApiKeysManager"

const key: ApiKey = { id: 1, name: "dashboard", createdAt: "2026-01-01T00:00:00Z", permissions: [], instanceIds: [] }

function renderManager() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ApiKeysManager />
      </TooltipProvider>
    </QueryClientProvider>
  )
  return queryClient
}

async function openCreateDialog({ customize = true } = {}) {
  const user = userEvent.setup()
  renderManager()
  await user.click(await screen.findByRole("button", { name: "Create API Key" }))
  const dialog = await screen.findByRole("dialog")
  if (customize) await openCustomize(user, dialog)
  return { user, dialog }
}

async function openCustomize(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  const trigger = within(dialog).getByRole("button", { name: "Customize access" })
  if (trigger.getAttribute("aria-expanded") !== "true") await user.click(trigger)
}

async function limitInstances(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  const toggle = within(dialog).getByRole("switch", { name: "Limit to some instances" })
  if (toggle.getAttribute("aria-checked") !== "true") await user.click(toggle)
}

const template = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}`) })

const box = (dialog: HTMLElement, name: string) => within(dialog).queryByRole("checkbox", { name })
const isChecked = (el: HTMLElement | null) => el?.getAttribute("aria-checked") === "true"
const isDisabled = (el: HTMLElement | null) => el?.hasAttribute("disabled")

beforeEach(() => {
  stubs.keys = []
  stubs.instances = [{ id: 1, name: "seedbox" }, { id: 2, name: "archive" }]
  stubs.created = []
  stubs.updated = []
  stubs.updateGate = null
  stubs.deleteGate = null
  stubs.listGate = null
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ApiKeysManager create dialog", () => {
  it("shows a picked instance that another session deleted, so the user can untick it", async () => {
    const user = userEvent.setup()
    const queryClient = renderManager()
    await user.click(await screen.findByRole("button", { name: "Create API Key" }))
    const dialog = await screen.findByRole("dialog")
    await limitInstances(user, dialog)
    await user.click(await within(dialog).findByRole("checkbox", { name: "seedbox" }))

    stubs.instances = [{ id: 2, name: "archive" }]
    await queryClient.invalidateQueries({ queryKey: ["instances"] })

    const gone = await within(dialog).findByRole("checkbox", { name: "Deleted instance 1" })
    expect(isChecked(gone)).toBe(true)
    await user.click(gone)
    expect(within(dialog).queryByRole("checkbox", { name: "Deleted instance 1" })).toBeNull()
  })

  it("offers only the levels that each area allows", async () => {
    const { dialog } = await openCreateDialog()

    const offered: Record<string, string[]> = {
      Instances: ["read", "write"],
      Torrents: ["read", "write"],
      "Cross-seed": ["read", "run", "write"],
      "Dir Scan": ["read", "run", "write"],
      Automations: ["read", "run", "write"],
      RSS: ["read", "run", "write"],
      Backups: ["read", "run", "write"],
      "Orphan scan": ["read", "run", "write"],
      "External programs": ["read", "run"],
      Indexers: ["read", "write"],
      Arr: ["read", "write"],
      Notifications: ["read", "write"],
      Settings: ["read", "write"],
      Logs: ["read", "write"],
      System: ["read"],
    }
    for (const [area, levels] of Object.entries(offered)) {
      for (const level of ["read", "run", "write"]) {
        expect(box(dialog, `${area}: ${level}`) !== null, `${area}: ${level}`).toBe(levels.includes(level))
      }
    }
  })

  it("keeps save disabled until the key has a name and a Permission", async () => {
    const { user, dialog } = await openCreateDialog()
    const save = within(dialog).getByRole("button", { name: "Create API Key" })

    await user.type(within(dialog).getByLabelText("Name"), "dashboard")
    expect(isDisabled(save)).toBe(true)

    await user.click(box(dialog, "Torrents: read")!)
    expect(isDisabled(save)).toBe(false)

    await user.click(box(dialog, "Torrents: read")!)
    expect(isDisabled(save)).toBe(true)
  })

  it("treats write as read and run, and run as neither", async () => {
    const { user, dialog } = await openCreateDialog()

    await user.click(box(dialog, "Cross-seed: run")!)
    expect(isChecked(box(dialog, "Cross-seed: read"))).toBe(false)
    expect(isDisabled(box(dialog, "Cross-seed: read"))).toBe(false)

    await user.click(box(dialog, "Automations: write")!)
    for (const included of ["Automations: read", "Automations: run"]) {
      expect(isChecked(box(dialog, included))).toBe(true)
      expect(isDisabled(box(dialog, included))).toBe(true)
    }

    await user.type(within(dialog).getByLabelText("Name"), "k")
    await user.click(within(dialog).getByRole("button", { name: "Create API Key" }))
    await screen.findByText("the-raw-key")
    expect(stubs.created).toEqual([{
      name: "k",
      permissions: [{ area: "crossSeed", level: "run" }, { area: "automations", level: "write" }],
      instanceIds: [],
    }])
  })

  it("greys out Cross-seed and Dir Scan while the key has an Instance limit, and does not save them", async () => {
    const { user, dialog } = await openCreateDialog()
    const save = within(dialog).getByRole("button", { name: "Create API Key" })
    await user.type(within(dialog).getByLabelText("Name"), "k")

    await user.click(box(dialog, "Cross-seed: run")!)
    expect(isDisabled(save)).toBe(false)

    await limitInstances(user, dialog)
    const seedbox = await within(dialog).findByRole("checkbox", { name: "seedbox" })
    await user.click(seedbox)
    for (const level of ["read", "run", "write"]) {
      for (const area of ["Cross-seed", "Dir Scan"]) {
        expect(isDisabled(box(dialog, `${area}: ${level}`)), `${area}: ${level}`).toBe(true)
        expect(isChecked(box(dialog, `${area}: ${level}`)), `${area}: ${level}`).toBe(false)
      }
    }
    expect(isDisabled(box(dialog, "Torrents: read"))).toBe(false)
    expect(isDisabled(save), "a key whose only Permission is greyed out has no Permission").toBe(true)

    await user.click(seedbox)
    expect(isChecked(box(dialog, "Cross-seed: run")), "the pick comes back with the limit gone").toBe(true)

    await user.click(seedbox)
    await user.click(box(dialog, "Torrents: read")!)
    await user.click(save)
    await screen.findByText("the-raw-key")
    expect(stubs.created).toEqual([{ name: "k", permissions: [{ area: "torrents", level: "read" }], instanceIds: [1] }])
  })
  it("keeps save off while the Instance limit is on with no instance picked, so the key does not reach all instances", async () => {
    const { user, dialog } = await openCreateDialog()
    const save = within(dialog).getByRole("button", { name: "Create API Key" })
    await user.type(within(dialog).getByLabelText("Name"), "k")
    await user.click(box(dialog, "Torrents: read")!)
    expect(isDisabled(save)).toBe(false)

    await limitInstances(user, dialog)
    expect(isDisabled(save)).toBe(true)
    expect(within(dialog).getByText("Pick an instance, or turn off Limit to some instances.")).toBeTruthy()

    const seedbox = await within(dialog).findByRole("checkbox", { name: "seedbox" })
    await user.click(seedbox)
    expect(isDisabled(save)).toBe(false)
    await user.click(seedbox)
    expect(isDisabled(save), "unticking the last instance leaves the limit on and empty").toBe(true)

    await user.click(within(dialog).getByRole("switch", { name: "Limit to some instances" }))
    await user.click(save)
    await screen.findByText("the-raw-key")
    expect(stubs.created).toEqual([{ name: "k", permissions: [{ area: "torrents", level: "read" }], instanceIds: [] }])
  })
})

describe("ApiKeysManager templates", () => {
  it("ticks the access of the tool and clears an Instance limit that its routes refuse", async () => {
    const { user, dialog } = await openCreateDialog()
    await user.type(within(dialog).getByLabelText("Name"), "autobrr")
    await user.click(box(dialog, "Torrents: write")!)
    await limitInstances(user, dialog)
    await user.click(await within(dialog).findByRole("checkbox", { name: "seedbox" }))

    await user.click(template(dialog, "autobrr"))

    expect(template(dialog, "autobrr").getAttribute("aria-pressed")).toBe("true")
    expect(within(dialog).getByText("Cross-seed and season-pack webhooks (not download client)")).toBeTruthy()
    expect(within(dialog).queryByRole("checkbox", { name: "Cross-seed: run" }), "a picked template folds the boxes away").toBeNull()
    expect(within(dialog).getByRole("switch", { name: "Limit to some instances" }).getAttribute("aria-checked")).toBe("false")
    await openCustomize(user, dialog)
    expect(isChecked(box(dialog, "Torrents: write"))).toBe(false)
    expect(isChecked(box(dialog, "Cross-seed: run"))).toBe(true)
    await user.click(within(dialog).getByRole("button", { name: "Create API Key" }))
    await screen.findByText("the-raw-key")
    expect(stubs.created).toEqual([{ name: "autobrr", permissions: [{ area: "crossSeed", level: "run" }], instanceIds: [] }])
  })

  it("narrows a key that holds every Permission and keeps its Instance limit", async () => {
    stubs.keys = [{ ...key, permissions: PERMISSION_AREAS.map(({ area, levels }) => ({ area, level: levels.at(-1)! })), instanceIds: [1] }]
    const user = userEvent.setup()
    renderManager()
    await user.click(await screen.findByRole("button", { name: "Edit dashboard" }))
    const dialog = await screen.findByRole("dialog")

    expect(isChecked(box(dialog, "Logs: write")), "a key that matches no template opens its boxes").toBe(true)
    await user.click(template(dialog, "dashbrr"))
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }))

    await waitFor(() => expect(stubs.updated).toEqual([{
      name: "dashboard",
      permissions: [{ area: "instances", level: "read" }],
      instanceIds: [1],
    }]))
  })

  it("asks for a name only when the user tries to create the key", async () => {
    const { user, dialog } = await openCreateDialog()
    await user.click(within(dialog).getByLabelText("Name"))
    await user.click(template(dialog, "dashbrr"))
    expect(within(dialog).queryByText("Name is required")).toBeNull()

    await user.click(within(dialog).getByRole("button", { name: "Create API Key" }))
    expect(within(dialog).getByText("Name is required")).toBeTruthy()
    expect(stubs.created).toEqual([])
  })

  it("drops the mark of the template once the user changes a box", async () => {
    const { user, dialog } = await openCreateDialog()
    await user.click(template(dialog, "dashbrr"))
    await openCustomize(user, dialog)
    await user.click(box(dialog, "Torrents: read")!)

    expect(template(dialog, "dashbrr").getAttribute("aria-pressed")).toBe("false")
    expect(within(dialog).getByRole("button", { name: /^Custom\s*Pick each/ }).getAttribute("aria-pressed")).toBe("true")
  })

  it("lists the templates in a drawer on a phone", async () => {
    stubPhone("upright")
    const { user, dialog } = await openCreateDialog({ customize: false })
    expect(within(dialog).queryByRole("button", { name: /^autobrr/ })).toBeNull()

    await user.click(within(dialog).getByRole("button", { name: "Pick a template" }))
    const drawer = await screen.findByRole("dialog", { name: "Pick a template" })
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true))
    fireEvent.click(within(drawer).getByRole("button", { name: /^qui-extension \(cross-seed\)/ }))

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Pick a template" })).toBeNull())
    expect(within(dialog).getByRole("button", { name: "qui-extension (cross-seed)" })).toBeTruthy()
    await openCustomize(user, dialog)
    expect(isChecked(box(dialog, "Cross-seed: write"))).toBe(true)
    expect(isChecked(box(dialog, "Torrents: write"))).toBe(true)
  })

  it.each([
    ["upright", "sheet-content"],
    ["tablet", "dialog-content"],
  ] as const)("on a %s screen, opens the create dialog as %s without focusing the name field", async (screenKind, slot) => {
    stubPhone(screenKind)
    const { dialog } = await openCreateDialog({ customize: false })

    expect(dialog.getAttribute("data-slot")).toBe(slot)
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(within(dialog).getByLabelText("Name"))
    expect(within(dialog).queryByRole("button", { name: /^autobrr/ }) !== null).toBe(screenKind === "tablet")
  })
})
