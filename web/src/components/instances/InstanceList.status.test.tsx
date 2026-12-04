/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { useInstances } from "@/hooks/useInstances"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { InstanceResponse } from "@/types"

import { InstanceList } from "./InstanceList"

const instances = [
  { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", isActive: true, connected: true },
  { id: 2, name: "library", host: "http://127.0.0.1:8081", isActive: true, connected: true },
] as InstanceResponse[]

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it("ignores a second flip of an instance while its own status save runs, and leaves the other switches usable", async () => {
  const answers = new Map<string, () => void>()
  const puts: string[] = []
  server.use(
    http.get("*/api/instances", () => HttpResponse.json(instances)),
    http.put("*/api/instances/:id/status", async ({ params }) => {
      puts.push(String(params.id))
      await new Promise<void>((resolve) => answers.set(String(params.id), resolve))
      return HttpResponse.json({ ...instances.find((instance) => String(instance.id) === params.id), isActive: false })
    })
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <InstanceList instances={instances} onEdit={() => {}} onChangeIcon={() => {}} onAdd={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>
  )
  const switchOf = (name: string) => within(screen.getByRole("listitem", { name })).getByRole<HTMLButtonElement>("switch")

  fireEvent.click(switchOf("seedbox"))
  await waitFor(() => expect(answers.has("1")).toBe(true))
  fireEvent.click(switchOf("seedbox"))
  fireEvent.click(switchOf("library"))
  await waitFor(() => expect(answers.has("2")).toBe(true))

  expect(switchOf("seedbox").disabled).toBe(false)
  expect(switchOf("library").disabled).toBe(false)
  expect(puts).toEqual(["1", "2"])
  answers.get("1")?.()
  answers.get("2")?.()
})

describe("the connection state of a row", () => {
  let stored: InstanceResponse
  let finishTest: (result: { connected: boolean; message?: string; error?: string }) => void

  beforeEach(() => {
    stored = { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", isActive: false, connected: false, hasDecryptionError: false } as InstanceResponse
    finishTest = () => {}
    server.use(
      http.get("*/api/instances", () => HttpResponse.json([stored])),
      http.put("*/api/instances/1/status", async ({ request }) => {
        const { isActive } = await request.json() as { isActive: boolean }
        stored = { ...stored, isActive, connected: false }
        return HttpResponse.json(stored)
      }),
      http.post("*/api/instances/1/test", async () => {
        const result = await new Promise<{ connected: boolean; message?: string; error?: string }>((resolve) => { finishTest = resolve })
        stored = { ...stored, connected: result.connected }
        return HttpResponse.json(result)
      })
    )
  })

  function Listed() {
    const { instances: listed } = useInstances()
    return listed ? <InstanceList instances={listed} onEdit={() => {}} onChangeIcon={() => {}} onAdd={() => {}} /> : null
  }

  function renderListed() {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TooltipProvider>
          <Listed />
        </TooltipProvider>
      </QueryClientProvider>
    )
  }

  const row = () => screen.getByRole("listitem", { name: "seedbox" })

  it("says Connecting after an enable until the connection test passes, then Connected", async () => {
    renderListed()
    await waitFor(() => expect(row().textContent).toContain("Disabled"))

    fireEvent.click(within(row()).getByRole("switch"))

    await waitFor(() => expect(row().textContent).toContain("Connecting…"))
    expect(row().textContent).not.toContain("Disconnected")
    finishTest({ connected: true, message: "Connection successful" })
    await waitFor(() => expect(row().textContent).toContain("Connected"))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("says Disconnected and names the reason when the test after an enable fails", async () => {
    renderListed()
    await waitFor(() => expect(row().textContent).toContain("Disabled"))

    fireEvent.click(within(row()).getByRole("switch"))
    await waitFor(() => expect(row().textContent).toContain("Connecting…"))
    finishTest({ connected: false, error: "connection refused" })

    await waitFor(() => expect(row().textContent).toContain("Disconnected"))
    expect(toast.error).toHaveBeenCalledWith("Connection test failed", { description: "Connection refused" })
  })

  it("marks a red row Connected as soon as its Test connection passes", async () => {
    stored = { ...stored, isActive: true }
    renderListed()
    await waitFor(() => expect(row().textContent).toContain("Disconnected"))

    fireEvent.click(within(row()).getByRole("button", { name: "Test connection" }))
    await waitFor(() => expect(row().textContent).toContain("Connecting…"))
    finishTest({ connected: true, message: "Connection successful" })

    await waitFor(() => expect(row().textContent).toContain("Connected"))
    expect(row().textContent).not.toContain("Disconnected")
    expect(toast.success).toHaveBeenCalledWith("Connection test passed", expect.anything())
  })
})
