/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { createElement, type ReactNode } from "react"
import { describe, expect, it } from "vitest"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { TrackerCustomization, TrackerCustomizationInput } from "@/types"
import { buildTrackerCustomizationMaps, trackerGroupKey, useCreateTrackerCustomization, useTrackerCustomizations, useUpdateTrackerCustomization } from "./useTrackerCustomizations"

function customization(id: number, displayName: string, domains: string[]): TrackerCustomization {
  return { id, displayName, domains, createdAt: "", updatedAt: "" }
}

function groupKeys(trackers: string[], customizations: TrackerCustomization[]): string[] {
  const { domainToCustomization } = buildTrackerCustomizationMaps(customizations)
  return trackers.map((tracker) => trackerGroupKey(tracker, domainToCustomization))
}

describe("trackerGroupKey", () => {
  it("keeps customizations apart when their display names differ only in case", () => {
    const keys = groupKeys(["ant.example", "other.example"], [
      customization(1, "ANT", ["ant.example"]),
      customization(2, "AnT", ["other.example"]),
    ])
    expect(new Set(keys).size).toBe(2)
  })

  it("keeps customizations apart when their display names are identical", () => {
    const keys = groupKeys(["a.example", "b.example"], [
      customization(1, "Tracker", ["a.example"]),
      customization(2, "Tracker", ["b.example"]),
    ])
    expect(new Set(keys).size).toBe(2)
  })

  it("groups every domain of one customization together", () => {
    const keys = groupKeys(["a.example", "B.example"], [customization(1, "Merged", ["a.example", "b.example"])])
    expect(new Set(keys).size).toBe(1)
  })

  it("keeps an uncustomized domain apart from a customization named after it", () => {
    const keys = groupKeys(["named.example", "plain.example"], [customization(1, "plain.example", ["named.example"])])
    expect(new Set(keys).size).toBe(2)
  })

  it("groups uncustomized domains case-insensitively", () => {
    const keys = groupKeys(["Plain.example", "plain.example"], [])
    expect(new Set(keys).size).toBe(1)
  })
})

describe("useCreateTrackerCustomization", () => {
  it("saves the first customization when the server answers null for the list", async () => {
    let stored: TrackerCustomization[] | null = null
    server.use(
      http.get("*/api/tracker-customizations", () => HttpResponse.json(stored)),
      http.post<never, TrackerCustomizationInput>("*/api/tracker-customizations", async ({ request }) => {
        const data = await request.json()
        stored = [customization(1, data.displayName, data.domains)]
        return HttpResponse.json(stored[0], { status: 201 })
      })
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(() => ({ list: useTrackerCustomizations(), create: useCreateTrackerCustomization() }), { wrapper })
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true))

    act(() => result.current.create.mutate({ displayName: "Bravo", domains: ["b.example.invalid"] }))

    await waitFor(() => expect(result.current.list.data).toEqual([customization(1, "Bravo", ["b.example.invalid"])]))
  })
})

describe("useUpdateTrackerCustomization", () => {
  it("keeps a queued merge when the merge before it fails and a third merge starts while it saves", async () => {
    let stored = customization(1, "Alpha", ["a.example.invalid"])
    const answers: ((fail: boolean) => void)[] = []
    server.use(
      http.get("*/api/tracker-customizations", () => HttpResponse.json([stored])),
      http.put<never, TrackerCustomizationInput>("*/api/tracker-customizations/1", async ({ request }) => {
        const data = await request.json()
        const fail = await new Promise<boolean>((resolve) => answers.push(resolve))
        if (fail) return HttpResponse.json({ error: "refused" }, { status: 500 })
        stored = { ...stored, ...data }
        return HttpResponse.json(stored)
      })
    )
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children)
    const { result } = renderHook(() => ({ list: useTrackerCustomizations(), update: useUpdateTrackerCustomization() }), { wrapper })
    await waitFor(() => expect(result.current.list.data).toHaveLength(1))
    const cachedDomains = () => client.getQueryData<TrackerCustomization[]>(["tracker-customizations"])?.[0]?.domains ?? []
    const merge = async (domain: string) => {
      act(() => result.current.update.mutate({ id: 1, data: { displayName: "Alpha", domains: [...new Set([...cachedDomains(), domain])] } }))
      await waitFor(() => expect(cachedDomains()).toContain(domain))
    }
    const answer = async (fail: boolean) => {
      await waitFor(() => expect(answers).toHaveLength(1))
      await act(async () => answers.shift()?.(fail))
    }

    await merge("c.example.invalid")
    await merge("d.example.invalid")
    await answer(true)
    await waitFor(() => expect(answers).toHaveLength(1))
    await merge("e.example.invalid")
    await answer(false)
    await answer(false)
    await waitFor(() => expect(result.current.update.isPending).toBe(false))

    expect(stored.domains).toEqual(["a.example.invalid", "c.example.invalid", "d.example.invalid", "e.example.invalid"])
  })
})
