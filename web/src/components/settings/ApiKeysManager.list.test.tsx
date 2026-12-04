/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { PERMISSION_AREAS, type ApiKeyPermission } from "@/lib/api-key-permissions"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import "@/i18n"
import type { ApiKey, ApiKeyRequest } from "@/types"

const stubs = vi.hoisted(() => ({
  keys: [] as ApiKey[],
  instances: [] as { id: number; name: string }[],
  created: [] as unknown[],
  updated: [] as unknown[],
  updateGate: null as Promise<void> | null,
  deleteGate: null as Promise<void> | null,
  listGate: null as Promise<void> | null,
  createGate: null as Promise<void> | null,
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
      await stubs.createGate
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

const template = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name: new RegExp(`^${name.replace(/[()]/g, "\\$&")}`) })

const box = (dialog: HTMLElement, name: string) => within(dialog).queryByRole("checkbox", { name })
const keyRow = async (name: string) => (await screen.findByText(name)).closest<HTMLElement>("[data-testid='api-key-row']")!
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
  stubs.createGate = null
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ApiKeysManager key list", () => {
  it("shows the Permissions and the Instance limit of each key", async () => {
    stubs.keys = [
      { ...key, id: 1, name: "open", permissions: [{ area: "torrents", level: "read" }] },
      { ...key, id: 2, name: "limited", permissions: [{ area: "logs", level: "write" }], instanceIds: [2, 99] },
      { ...key, id: 3, name: "gone", permissions: [{ area: "system", level: "read" }], instanceIds: [99] },
    ]
    renderManager()

    expect((await keyRow("open")).textContent).toContain("readTorrents")
    await waitFor(async () => expect((await keyRow("open")).textContent).toContain("ReachesAll instances"))
    expect((await keyRow("limited")).textContent).toContain("writeLogs")
    expect((await keyRow("limited")).textContent).toContain("ReachesOnly archive")
    expect((await keyRow("gone")).textContent).toContain("ReachesNo instances.")
  })

  it("names the level of each area when the access map opens", async () => {
    const user = userEvent.setup()
    stubs.keys = [{ ...key, permissions: [{ area: "rss", level: "run" }] }]
    renderManager()

    await user.click(await screen.findByRole("button", { name: "Show access by area for dashboard" }))
    const dialog = await screen.findByRole("dialog")
    const terms = within(dialog).getAllByRole("term")
    expect(terms).toHaveLength(15)
    const levelOf = (area: string) => terms.find(term => term.textContent === area)?.nextElementSibling?.textContent
    expect(levelOf("RSS")).toBe("run")
    expect(levelOf("Logs")).toBe("no access")
  })

  it("shows only the access that a nearly full key lacks", async () => {
    stubs.keys = [{
      ...key,
      permissions: PERMISSION_AREAS.flatMap(({ area, levels }): ApiKeyPermission[] => {
        if (area === "settings") return [{ area, level: "read" }]
        return levels.includes("write") ? [{ area, level: "write" }] : levels.map(level => ({ area, level }))
      }),
    }]
    renderManager()

    expect((await keyRow("dashboard")).textContent).toContain("All areas except Settings (read only)")
  })

  it("does not call a limit empty before the instances load", async () => {
    stubs.keys = [{ ...key, permissions: [{ area: "system", level: "read" }], instanceIds: [1] }]
    stubs.instances = new Promise(() => {}) as never
    renderManager()

    const row = await keyRow("dashboard")
    expect(row.textContent).not.toContain("No instances")
  })

  it("names the delete button after the key", async () => {
    stubs.keys = [key]
    renderManager()
    await keyRow("dashboard")
    expect(screen.getByRole("button", { name: "Delete dashboard" })).toBeTruthy()
  })
})

describe("ApiKeysManager edit dialog", () => {
  it("keeps the dialog of another key open when an earlier save finishes", async () => {
    stubs.keys = [
      { ...key, permissions: [{ area: "logs", level: "read" }] },
      { ...key, id: 2, name: "wallboard", permissions: [{ area: "logs", level: "read" }] },
    ]
    let finishSave = () => {}
    stubs.updateGate = new Promise<void>((resolve) => { finishSave = resolve })
    const user = userEvent.setup()
    const queryClient = renderManager()

    await user.click(await screen.findByRole("button", { name: "Edit dashboard" }))
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save changes" }))
    await waitFor(() => expect(stubs.updated).toHaveLength(1))
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await user.click(screen.getByRole("button", { name: "Edit wallboard" }))
    const second = await screen.findByRole("dialog")
    expect((within(second).getByLabelText("Name") as HTMLInputElement).value).toBe("wallboard")

    finishSave()
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(screen.queryByRole("dialog")).not.toBeNull()
  })

  async function openEditDialog() {
    const user = userEvent.setup()
    renderManager()
    await user.click(await screen.findByRole("button", { name: "Edit dashboard" }))
    const dialog = await screen.findByRole("dialog")
    await openCustomize(user, dialog)
    return { user, dialog }
  }

  it("changes the name, the Permissions, and the Instance limit, and the list shows the result", async () => {
    stubs.keys = [{ ...key, permissions: [{ area: "torrents", level: "read" }], instanceIds: [1] }]
    const { user, dialog } = await openEditDialog()
    const name = within(dialog).getByLabelText("Name")
    expect((name as HTMLInputElement).value).toBe("dashboard")
    expect(isChecked(box(dialog, "Torrents: read"))).toBe(true)
    expect(isChecked(await within(dialog).findByRole("checkbox", { name: "seedbox" }))).toBe(true)

    await user.clear(name)
    await user.type(name, "wallboard")
    await user.click(box(dialog, "Torrents: read")!)
    await user.click(box(dialog, "Logs: read")!)
    await user.click(within(dialog).getByRole("checkbox", { name: "seedbox" }))
    await user.click(within(dialog).getByRole("checkbox", { name: "archive" }))
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(stubs.updated).toEqual([{ name: "wallboard", permissions: [{ area: "logs", level: "read" }], instanceIds: [2] }])
    const row = await keyRow("wallboard")
    await waitFor(() => expect(row.textContent).toContain("readLogs"))
    expect(row.textContent).toContain("ReachesOnly archive")
    expect(row.textContent).not.toContain("the-raw-key")
  })

  it("keeps a deleted instance in the limit, so an edit does not open the key to all instances", async () => {
    stubs.keys = [{ ...key, permissions: [{ area: "torrents", level: "read" }], instanceIds: [99] }]
    const { user, dialog } = await openEditDialog()

    expect(isChecked(await within(dialog).findByRole("checkbox", { name: "Deleted instance 99" }))).toBe(true)
    expect(isDisabled(box(dialog, "Cross-seed: read"))).toBe(true)

    await user.click(within(dialog).getByRole("button", { name: "Save changes" }))
    await waitFor(() => expect(stubs.updated).toEqual([{
      name: "dashboard",
      permissions: [{ area: "torrents", level: "read" }],
      instanceIds: [99],
    }]))
  })
})

describe("ApiKeysManager new key", () => {
  it("keeps the new key on the card after the dialog closes, until the user presses Done", async () => {
    const { user, dialog } = await openCreateDialog({ customize: false })
    await user.type(within(dialog).getByLabelText("Name"), "wallboard")
    await user.click(template(dialog, "dashbrr"))
    await user.click(within(dialog).getByRole("button", { name: "Create API Key" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    const notice = await screen.findByRole("status")
    expect(within(notice).getByText("the-raw-key")).toBeTruthy()
    await user.keyboard("{Escape}")
    expect(screen.getByRole("status")).toBe(notice)
    expect(isDisabled(screen.getByRole("button", { name: "Create API Key" }))).toBe(true)
    expect(await keyRow("wallboard")).toBeTruthy()

    await user.click(within(notice).getByRole("button", { name: "Done" }))
    expect(screen.queryByText("the-raw-key")).toBeNull()
    expect(isDisabled(screen.getByRole("button", { name: "Create API Key" }))).toBe(false)
  })

  it("creates no second key while the first create runs, so the first key stays on the card", async () => {
    let finishCreate = () => {}
    stubs.createGate = new Promise<void>((resolve) => { finishCreate = resolve })
    const { user, dialog } = await openCreateDialog({ customize: false })
    await user.type(within(dialog).getByLabelText("Name"), "wallboard")
    await user.click(template(dialog, "dashbrr"))
    await user.click(within(dialog).getByRole("button", { name: "Create API Key" }))
    await waitFor(() => expect(stubs.created).toHaveLength(1))
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await user.click(screen.getByRole("button", { name: "Create API Key" }))
    const second = await screen.findByRole("dialog")
    await user.type(within(second).getByLabelText("Name"), "monitor")
    await user.click(template(second, "dashbrr"))
    await user.click(within(second).getByRole("button", { name: "Create API Key" }))
    expect(stubs.created).toHaveLength(1)

    finishCreate()
    const notice = await screen.findByRole("status")
    expect(within(notice).getByText("the-raw-key")).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})

describe("ApiKeysManager saves", () => {
  it("shows the saved key in the list before the refetch answers", async () => {
    stubs.keys = [{ ...key, permissions: [{ area: "torrents", level: "read" }] }]
    const user = userEvent.setup()
    renderManager()
    await user.click(await screen.findByRole("button", { name: "Edit dashboard" }))
    const dialog = await screen.findByRole("dialog")
    stubs.listGate = new Promise(() => {})
    const name = within(dialog).getByLabelText("Name")
    await user.clear(name)
    await user.type(name, "wallboard")
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }))

    expect(await keyRow("wallboard")).toBeTruthy()
    expect(screen.queryByText("dashboard")).toBeNull()
  })

  it("keeps a revoked key until the server confirms, then drops it", async () => {
    stubs.keys = [key, { ...key, id: 2, name: "wallboard" }]
    let finishDelete = () => {}
    stubs.deleteGate = new Promise<void>((resolve) => { finishDelete = resolve })
    const user = userEvent.setup()
    renderManager()
    await user.click(await screen.findByRole("button", { name: "Delete dashboard" }))
    const confirm = await screen.findByRole("alertdialog")
    expect(within(confirm).getByText(/dashboard/)).toBeTruthy()
    stubs.listGate = new Promise(() => {})
    await user.click(within(confirm).getByRole("button", { name: "Delete key" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect((await keyRow("dashboard")).getAttribute("aria-busy")).toBe("true")
    expect(screen.getByRole("button", { name: "Edit dashboard" }).hasAttribute("disabled")).toBe(true)
    expect(screen.getByRole("button", { name: "Edit wallboard" }).hasAttribute("disabled")).toBe(false)
    finishDelete()
    await waitFor(() => expect(screen.queryByText("dashboard")).toBeNull())
    expect(await keyRow("wallboard")).toBeTruthy()
  })
})
