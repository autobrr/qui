/*
 * Copyright (c) 2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { HttpResponse, http } from "msw"
import { beforeEach, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { useInstances } from "@/hooks/useInstances"
import "@/i18n"
import { server } from "@/test/msw/server"
import type { InstanceResponse } from "@/types"

import { InstanceList } from "./InstanceList"

const stored = [
  { id: 1, name: "seedbox", host: "http://127.0.0.1:8080", isActive: true, connected: true },
  { id: 2, name: "library", host: "http://127.0.0.1:8081", isActive: true, connected: true },
  { id: 3, name: "archive", host: "http://127.0.0.1:8082", isActive: true, connected: true },
] as InstanceResponse[]

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const ROW_HEIGHT = 60

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const item = this.closest("li")
    const index = item?.parentElement ? [...item.parentElement.children].indexOf(item) : 0
    const top = index * ROW_HEIGHT
    return DOMRect.fromRect({ x: 0, y: top, width: 600, height: ROW_HEIGHT - 4 })
  })
})

function Listed() {
  const { instances } = useInstances()
  return instances ? <InstanceList instances={instances} onEdit={() => {}} onChangeIcon={() => {}} onAdd={() => {}} /> : null
}

const shownOrder = () => screen.getAllByRole("listitem").map((item) => item.textContent?.match(/seedbox|library|archive/)?.[0])

it("drops the third instance above the first at once, and puts the old order back when the server refuses the save", async () => {
  let refuse: () => void = () => {}
  const saved: number[][] = []
  server.use(
    http.get("*/api/instances", () => HttpResponse.json(stored)),
    http.put("*/api/instances/order", async ({ request }) => {
      const { instanceIds } = await request.json() as { instanceIds: number[] }
      saved.push(instanceIds)
      await new Promise<void>((resolve) => { refuse = resolve })
      return HttpResponse.json({ error: "database is locked" }, { status: 500 })
    })
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <Listed />
      </TooltipProvider>
    </QueryClientProvider>
  )
  await waitFor(() => expect(shownOrder()).toEqual(["seedbox", "library", "archive"]))

  const handle = within(screen.getByRole("listitem", { name: "archive" })).getByRole("button", { name: "Drag to reorder the instance" })
  handle.focus()
  for (const code of ["Space", "ArrowUp", "ArrowUp", "Space"]) {
    await act(async () => {
      fireEvent.keyDown(handle, { code })
      await new Promise((resolve) => setTimeout(resolve))
    })
  }

  await waitFor(() => expect(shownOrder()).toEqual(["archive", "seedbox", "library"]))
  await waitFor(() => expect(saved).toEqual([[3, 1, 2]]))
  expect(shownOrder()).toEqual(["archive", "seedbox", "library"])

  refuse()

  await waitFor(() => expect(shownOrder()).toEqual(["seedbox", "library", "archive"]))
  expect(toast.error).toHaveBeenCalledWith("Could not reorder the instances", expect.objectContaining({ description: expect.stringContaining("database is locked") }))
})
