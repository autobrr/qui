/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { TrackerCustomization } from "@/types"

const mocks = vi.hoisted(() => ({
  instances: [] as { id: number; isActive: boolean }[],
  activeTrackers: {} as Record<string, string>,
  customizations: [] as TrackerCustomization[],
  listTrackerCustomizations: vi.fn(),
  createTrackerCustomization: vi.fn(),
  updateTrackerCustomization: vi.fn(),
  deleteTrackerCustomization: vi.fn(),
}))

vi.mock("react-i18next", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-i18next")>(),
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("@/hooks/useInstances", () => ({ useInstances: () => ({ instances: mocks.instances }) }))
vi.mock("@/hooks/useTrackerIcons", () => ({ useTrackerIcons: () => ({ data: {} }) }))
vi.mock("@/lib/incognito/mode", () => ({ useIncognitoMode: () => [false, () => {}] }))
vi.mock("@/lib/api", () => ({
  api: {
    getActiveTrackers: () => Promise.resolve(mocks.activeTrackers),
    listTrackerCustomizations: mocks.listTrackerCustomizations,
    createTrackerCustomization: mocks.createTrackerCustomization,
    updateTrackerCustomization: mocks.updateTrackerCustomization,
    deleteTrackerCustomization: mocks.deleteTrackerCustomization,
  },
}))

import { TooltipProvider } from "@/components/ui/tooltip"
import { useCreateTrackerCustomization, useDeleteTrackerCustomization, useTrackerCustomizations, useUpdateTrackerCustomization } from "@/hooks/useTrackerCustomizations"
import { TrackerCustomizationsManager } from "./TrackerCustomizationsManager"

function customization(id: number, displayName: string, domains: string[]): TrackerCustomization {
  return { id, displayName, domains, createdAt: "", updatedAt: "" }
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function renderManager() {
  const client = newClient()
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TrackerCustomizationsManager />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

async function confirmDelete() {
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "trackerCustomizations.deleteDialog.confirm" }))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.instances = []
  mocks.activeTrackers = {}
  vi.unstubAllGlobals()
})

describe("TrackerCustomizationsManager", () => {
  it("clears the group selection when the selected customization is deleted", async () => {
    mocks.customizations = [customization(1, "Alpha", ["a.example.invalid"]), customization(2, "Bravo", ["b.example.invalid"])]
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve(mocks.customizations))
    mocks.deleteTrackerCustomization.mockImplementation((id: number) => {
      mocks.customizations = mocks.customizations.filter(c => c.id !== id)
      return Promise.resolve()
    })
    renderManager()

    fireEvent.click(await screen.findByRole("checkbox", { name: "Alpha" }))
    expect(screen.queryByRole("checkbox", { name: "Bravo" })).toBeNull()

    fireEvent.click(screen.getAllByRole("button", { name: "trackerCustomizations.delete" })[0])
    await confirmDelete()

    await waitFor(() => expect(screen.queryByText("Alpha")).toBeNull())
    expect(screen.queryByRole("checkbox", { name: "Bravo" })).not.toBeNull()
  })

  it("asks again about a conflict after the pasted text changes", async () => {
    mocks.customizations = [customization(1, "Alpha", ["a.example.invalid"]), customization(2, "Bravo", ["b.example.invalid"])]
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve(mocks.customizations))
    renderManager()
    await screen.findByText("Alpha")

    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importButton" }))
    const input = await screen.findByLabelText("trackerCustomizations.importDialog.jsonData")
    const importButton = () => screen.getByRole("button", { name: "trackerCustomizations.importDialog.import" })

    fireEvent.change(input, { target: { value: JSON.stringify({ trackerCustomizations: [{ displayName: "New", domains: ["a.example.invalid"] }] }) } })
    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importDialog.overwrite" }))
    expect(importButton().hasAttribute("disabled")).toBe(false)

    fireEvent.change(input, { target: { value: JSON.stringify({ trackerCustomizations: [{ displayName: "Other", domains: ["b.example.invalid"] }] }) } })
    expect(importButton().hasAttribute("disabled")).toBe(true)
  })

  it("keeps the import dialog open with its progress until the last entry answers", async () => {
    mocks.customizations = []
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve(mocks.customizations))
    const finishes: (() => void)[] = []
    mocks.createTrackerCustomization.mockImplementation((data: { displayName: string; domains: string[] }) => new Promise(resolve => {
      finishes.push(() => resolve(customization(finishes.length + 10, data.displayName, data.domains)))
    }))
    renderManager()
    await screen.findByText("trackerCustomizations.emptyTitle")
    const text = JSON.stringify({ trackerCustomizations: [
      { displayName: "New", domains: ["n.example.invalid"] },
      { displayName: "Next", domains: ["m.example.invalid"] },
    ] })
    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importButton" }))
    fireEvent.change(await screen.findByLabelText("trackerCustomizations.importDialog.jsonData"), { target: { value: text } })
    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importDialog.import" }))
    await waitFor(() => expect(mocks.createTrackerCustomization).toHaveBeenCalledTimes(1))

    expect(screen.getByRole("button", { name: "trackerCustomizations.importDialog.importingProgress" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "actions.cancel" }).hasAttribute("disabled")).toBe(true)

    await act(async () => finishes[0]())
    await waitFor(() => expect(mocks.createTrackerCustomization).toHaveBeenCalledTimes(2))
    expect(screen.queryByLabelText("trackerCustomizations.importDialog.jsonData")).not.toBeNull()

    await act(async () => finishes[1]())
    await waitFor(() => expect(screen.queryByLabelText("trackerCustomizations.importDialog.jsonData")).toBeNull())
  })

  it("drops a domain from the selection when an import gives it a customization", async () => {
    mocks.deleteTrackerCustomization.mockImplementation((id: number) => {
      mocks.customizations = mocks.customizations.filter(c => c.id !== id)
      return Promise.resolve()
    })
    mocks.instances = [{ id: 1, isActive: true }]
    mocks.activeTrackers = { "a.example.invalid": "https://a.example.invalid/announce", "b.example.invalid": "https://b.example.invalid/announce" }
    mocks.customizations = []
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve(mocks.customizations))
    mocks.createTrackerCustomization.mockImplementation((data: { displayName: string; domains: string[] }) => {
      const created = customization(9, data.displayName, data.domains)
      mocks.customizations = [created]
      return Promise.resolve(created)
    })
    renderManager()

    fireEvent.click(await screen.findByRole("checkbox", { name: "a.example.invalid" }))
    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importButton" }))
    fireEvent.change(await screen.findByLabelText("trackerCustomizations.importDialog.jsonData"), {
      target: { value: JSON.stringify({ trackerCustomizations: [{ displayName: "Alpha", domains: ["a.example.invalid"] }] }) },
    })
    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importDialog.import" }))

    await screen.findByText("Alpha")
    expect(screen.queryByRole("button", { name: "trackerCustomizations.addToMerge" })).toBeNull()
    expect(screen.queryByRole("listitem", { name: "a.example.invalid" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.delete" }))
    await confirmDelete()
    const box = await screen.findByRole("checkbox", { name: "a.example.invalid" })
    expect(box.getAttribute("aria-checked")).toBe("false")
    expect(screen.queryByRole("button", { name: "trackerCustomizations.addToMerge" })).toBeNull()
  })

  it("keeps the selection of a rename that opens after an import", async () => {
    mocks.instances = [{ id: 1, isActive: true }]
    mocks.activeTrackers = { "a.example.invalid": "https://a.example.invalid/announce", "b.example.invalid": "https://b.example.invalid/announce" }
    mocks.customizations = []
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve(mocks.customizations))
    let finishImport = () => {}
    mocks.createTrackerCustomization
      .mockImplementationOnce((data: { displayName: string; domains: string[] }) => new Promise(resolve => {
        finishImport = () => resolve(customization(9, data.displayName, data.domains))
      }))
      .mockImplementation((data: { displayName: string; domains: string[] }) => Promise.resolve(customization(10, data.displayName, data.domains)))
    renderManager()
    await screen.findByText("b.example.invalid")

    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importButton" }))
    fireEvent.change(await screen.findByLabelText("trackerCustomizations.importDialog.jsonData"), {
      target: { value: JSON.stringify({ trackerCustomizations: [{ displayName: "Other", domains: ["x.example.invalid"] }] }) },
    })
    fireEvent.click(screen.getByRole("button", { name: "trackerCustomizations.importDialog.import" }))
    await waitFor(() => expect(mocks.createTrackerCustomization).toHaveBeenCalledTimes(1))
    expect(screen.getByRole("button", { name: "actions.cancel" }).hasAttribute("disabled")).toBe(true)
    await act(async () => finishImport())
    await waitFor(() => expect(screen.queryByLabelText("trackerCustomizations.importDialog.jsonData")).toBeNull())

    fireEvent.click(within(screen.getByRole("listitem", { name: "b.example.invalid" })).getAllByRole("button", { name: "trackerCustomizations.rename" })[0])
    fireEvent.change(await screen.findByLabelText("trackerCustomizations.customizeDialog.displayName"), { target: { value: "Bravo" } })

    fireEvent.click(await screen.findByRole("button", { name: "trackerCustomizations.customizeDialog.renameAction" }))
    await waitFor(() => expect(mocks.createTrackerCustomization).toHaveBeenLastCalledWith({ displayName: "Bravo", domains: ["b.example.invalid"] }))
  })

  it("renames the tracker of an open rename when an earlier merge fails", async () => {
    mocks.instances = [{ id: 1, isActive: true }]
    mocks.activeTrackers = {
      "a.example.invalid": "https://a.example.invalid/announce",
      "b.example.invalid": "https://b.example.invalid/announce",
      "g.example.invalid": "https://g.example.invalid/announce",
    }
    mocks.customizations = [customization(1, "Group", ["g.example.invalid"])]
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve(mocks.customizations))
    let refuse = () => {}
    mocks.updateTrackerCustomization.mockReturnValue(new Promise((_resolve, reject) => { refuse = () => reject(new Error("refused")) }))
    mocks.createTrackerCustomization.mockImplementation((data: { displayName: string; domains: string[] }) => Promise.resolve(customization(10, data.displayName, data.domains)))
    renderManager()

    fireEvent.click(await screen.findByRole("checkbox", { name: "a.example.invalid" }))
    fireEvent.click(within(screen.getByRole("listitem", { name: "Group" })).getAllByRole("button", { name: "trackerCustomizations.mergeTooltip" })[0])
    await waitFor(() => expect(mocks.updateTrackerCustomization).toHaveBeenCalledTimes(1))

    fireEvent.click(within(screen.getByRole("listitem", { name: "b.example.invalid" })).getAllByRole("button", { name: "trackerCustomizations.rename" })[0])
    fireEvent.change(await screen.findByLabelText("trackerCustomizations.customizeDialog.displayName"), { target: { value: "Bravo" } })
    await act(async () => refuse())

    fireEvent.click(await screen.findByRole("button", { name: "trackerCustomizations.customizeDialog.renameAction" }))
    await waitFor(() => expect(mocks.createTrackerCustomization).toHaveBeenLastCalledWith({ displayName: "Bravo", domains: ["b.example.invalid"] }))
  })
})

describe("useUpdateTrackerCustomization", () => {
  it("puts the saved customization in the cache before the refetch answers", async () => {
    const client = newClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const saved = customization(1, "Alpha", ["a.example.invalid", "c.example.invalid"])
    mocks.listTrackerCustomizations
      .mockResolvedValueOnce([customization(1, "Alpha", ["a.example.invalid"])])
      .mockImplementation(() => new Promise(() => {}))
    mocks.updateTrackerCustomization.mockResolvedValue(saved)

    const { result } = renderHook(() => ({ list: useTrackerCustomizations(), update: useUpdateTrackerCustomization() }), { wrapper })
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))

    await act(() => result.current.update.mutateAsync({ id: 1, data: { displayName: "Alpha", domains: saved.domains } }))

    expect(client.getQueryData<TrackerCustomization[]>(["tracker-customizations"])?.[0].domains).toEqual(saved.domains)
  })
})

describe("tracker customization mutations", () => {
  function renderMutations(list: TrackerCustomization[]) {
    const client = newClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    mocks.listTrackerCustomizations.mockResolvedValueOnce(list).mockImplementation(() => new Promise(() => {}))
    const hook = renderHook(() => ({
      list: useTrackerCustomizations(),
      create: useCreateTrackerCustomization(),
      update: useUpdateTrackerCustomization(),
      remove: useDeleteTrackerCustomization(),
    }), { wrapper })
    const cached = () => client.getQueryData<TrackerCustomization[]>(["tracker-customizations"])
    return { ...hook, cached }
  }

  function gate() {
    let fail: (error: Error) => void = () => {}
    const promise = new Promise<never>((_resolve, reject) => { fail = reject })
    return { promise, fail: () => fail(new Error("refused")) }
  }

  it("shows a new customization before the server answers and drops it when the create fails", async () => {
    const answer = gate()
    mocks.createTrackerCustomization.mockReturnValue(answer.promise)
    const { result, cached } = renderMutations([customization(1, "Alpha", ["a.example.invalid"])])
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))

    act(() => result.current.create.mutate({ displayName: "Bravo", domains: ["b.example.invalid"] }))
    await waitFor(() => expect(cached()?.map(c => c.displayName)).toEqual(["Alpha", "Bravo"]))

    await act(async () => answer.fail())
    await waitFor(() => expect(cached()?.map(c => c.displayName)).toEqual(["Alpha"]))
  })

  it("shows an edit before the server answers and restores the old one when it fails", async () => {
    const answer = gate()
    mocks.updateTrackerCustomization.mockReturnValue(answer.promise)
    const { result, cached } = renderMutations([customization(1, "Alpha", ["a.example.invalid"])])
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))

    act(() => result.current.update.mutate({ id: 1, data: { displayName: "Alpha", domains: ["a.example.invalid", "c.example.invalid"] } }))
    await waitFor(() => expect(cached()?.[0].domains).toEqual(["a.example.invalid", "c.example.invalid"]))

    await act(async () => answer.fail())
    await waitFor(() => expect(cached()?.[0].domains).toEqual(["a.example.invalid"]))
  })

  it("keeps a second merge into a group when the server writes the first save last", async () => {
    let stored = customization(1, "Alpha", ["a.example.invalid"])
    const waiting: (() => void)[] = []
    mocks.updateTrackerCustomization.mockImplementation((_id: number, data: { displayName: string; domains: string[] }) => new Promise(resolve => {
      waiting.push(() => {
        stored = { ...stored, ...data }
        resolve(stored)
      })
    }))
    const { result } = renderMutations([stored])
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))

    act(() => {
      result.current.update.mutate({ id: 1, data: { displayName: "Alpha", domains: ["a.example.invalid", "c.example.invalid"] } })
      result.current.update.mutate({ id: 1, data: { displayName: "Alpha", domains: ["a.example.invalid", "c.example.invalid", "d.example.invalid"] } })
    })
    for (let answered = 0; answered < 2; answered++) {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0))
      await act(() => new Promise(resolve => setTimeout(resolve, 0)))
      await act(async () => waiting.pop()?.())
    }

    expect(stored.domains).toEqual(["a.example.invalid", "c.example.invalid", "d.example.invalid"])
  })

  it("keeps a merge that is still queued when a later merge starts after the first save answers", async () => {
    let stored = customization(1, "Alpha", ["a.example.invalid"])
    const waiting: (() => void)[] = []
    mocks.updateTrackerCustomization.mockImplementation((_id: number, data: { displayName: string; domains: string[] }) => new Promise(resolve => {
      waiting.push(() => {
        stored = { ...stored, ...data }
        resolve(stored)
      })
    }))
    const { result, cached } = renderMutations([stored])
    mocks.listTrackerCustomizations.mockImplementation(() => Promise.resolve([stored]))
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))
    const merge = async (domain: string) => {
      act(() => result.current.update.mutate({
        id: 1,
        data: { displayName: "Alpha", domains: [...new Set([...cached()?.[0]?.domains ?? [], domain])] },
      }))
      await waitFor(() => expect(cached()?.[0]?.domains).toContain(domain))
    }
    const answer = async () => {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0))
      await act(async () => waiting.shift()?.())
      await act(() => new Promise(resolve => setTimeout(resolve, 0)))
    }

    await merge("c.example.invalid")
    await merge("d.example.invalid")
    await answer()
    await merge("e.example.invalid")
    await answer()
    await answer()

    expect(stored.domains).toEqual(["a.example.invalid", "c.example.invalid", "d.example.invalid", "e.example.invalid"])
  })

  it("removes a deleted customization at once and brings it back when the delete fails", async () => {
    const answer = gate()
    mocks.deleteTrackerCustomization.mockReturnValue(answer.promise)
    const { result, cached } = renderMutations([customization(1, "Alpha", ["a.example.invalid"]), customization(2, "Bravo", ["b.example.invalid"])])
    await waitFor(() => expect(result.current.list.data).toHaveLength(2))

    act(() => result.current.remove.mutate(1))
    await waitFor(() => expect(cached()?.map(c => c.id)).toEqual([2]))

    await act(async () => answer.fail())
    await waitFor(() => expect(cached()?.map(c => c.id)).toEqual([1, 2]))
  })
})
